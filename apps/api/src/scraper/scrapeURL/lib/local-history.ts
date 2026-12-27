import { createHash } from "node:crypto";
import { z } from "zod";
import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import type { EngineScrapeResult } from "../engines";
import { redisEvictConnection as redis } from "../../../services/redis";
import { hasCustomRequestContext } from "./request-context";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const MAX_BYTES = 2 * 1024 * 1024;
const DAY = 86400;

function privateRequest(meta: Meta) {
  const target = new URL(meta.rewrittenUrl ?? meta.url);
  return (
    meta.ctx.zeroDataRetention ||
    meta.internalOptions.zeroDataRetention ||
    meta.mock !== null ||
    !!target.username ||
    !!target.password ||
    hasCustomRequestContext(meta.options) ||
    meta.internalOptions.isPreCrawl ||
    ["robots-txt", "sitemap"].includes(meta.internalOptions.teamId)
  );
}

function identity(meta: Meta) {
  return [meta.ctx.teamId, meta.ctx.apiKeyId, meta.url, meta.rewrittenUrl];
}

function cacheKey(meta: Meta, engine: string) {
  const { maxAge, storeInCache, timeout, ...settings } = meta.options;
  if (
    (maxAge === undefined && storeInCache === undefined) ||
    (engine !== "fetch" && engine !== "playwright") ||
    privateRequest(meta) ||
    settings.formats.some(
      f =>
        ![
          "markdown",
          "rawHtml",
          "html",
          "links",
          "images",
          "emails",
          "phoneNumbers",
        ].includes(f.type),
    )
  )
    return;
  return (
    "smartcrawl:page:" +
    hash(JSON.stringify([identity(meta), engine, settings]))
  );
}

const entry = z.object({
  time: z.number(),
  url: z.string(),
  html: z.string(),
  markdown: z.string().optional(),
  statusCode: z.literal(200),
  contentType: z.string().optional(),
  etag: z.string().optional(),
});

export async function readCachedPage(
  meta: Meta,
  engine: string,
): Promise<EngineScrapeResult | undefined> {
  const key = cacheKey(meta, engine);
  if (!key || !meta.options.maxAge) return;
  try {
    const raw = await redis.get(key);
    if (!raw) return;
    const { time, ...page } = entry.parse(JSON.parse(raw));
    const age = Date.now() - time;
    if (
      age < 0 ||
      age >= meta.options.maxAge ||
      page.url !== new URL(meta.rewrittenUrl ?? meta.url).href
    )
      return;
    return {
      ...page,
      proxyUsed: "basic",
      cacheInfo: { created_at: new Date(time) },
    };
  } catch {
    meta.logger.warn("Ignoring unreadable local page cache entry");
  }
}

// Only store the winning engine's raw page. Each hit goes back through
// the normal validation, policy checks, transformers and job accounting.
export async function writeCachedPage(
  meta: Meta,
  engine: string,
  result: EngineScrapeResult,
) {
  const key = cacheKey(meta, engine);
  if (!key) return false;
  if (
    result.cacheInfo ||
    meta.options.storeInCache === false ||
    !result.cacheable ||
    result.statusCode !== 200 ||
    result.error ||
    result.partial ||
    result.url !== new URL(meta.rewrittenUrl ?? meta.url).href ||
    result.html.length > MAX_BYTES
  )
    return true;
  const data = JSON.stringify(entry.parse({ ...result, time: Date.now() }));
  if (Buffer.byteLength(data) <= MAX_BYTES) {
    try {
      await redis.set(key, data, "EX", 7 * DAY);
    } catch {
      meta.logger.warn("Could not store local page cache entry");
    }
  }
  return true;
}

const snapshot = z.object({
  time: z.string(),
  text: z.string(),
  fields: z.record(z.string(), z.unknown()),
});

function diff(before: string, after: string) {
  if (before === after) return "";
  const oldLines = before.split("\n"),
    newLines = after.split("\n");
  let first = 0;
  while (first < oldLines.length && oldLines[first] === newLines[first])
    first++;
  let end = 0;
  while (
    end < Math.min(oldLines.length, newLines.length) - first &&
    oldLines.at(-1 - end) === newLines.at(-1 - end)
  )
    end++;
  const removed = oldLines.slice(first, oldLines.length - end);
  const added = newLines.slice(first, newLines.length - end);
  return (
    [
      "--- a/page.md",
      "+++ b/page.md",
      "@@ -" +
        (first + Number(!!removed.length)) +
        "," +
        removed.length +
        " +" +
        (first + Number(!!added.length)) +
        "," +
        added.length +
        " @@",
      ...removed.map(line => "-" + line),
      ...added.map(line => "+" + line),
    ].join("\n") + "\n"
  );
}

export async function trackPage(meta: Meta, document: Document) {
  const option = meta.options.formats.find(f => f.type === "changeTracking");
  if (
    !option ||
    document.markdown === undefined ||
    document.metadata.statusCode !== 200 ||
    document.metadata.partial ||
    document.metadata.error
  )
    return;
  if (privateRequest(meta))
    throw new Error("Tracking requires a public page with retention enabled");
  const text = document.markdown.replace(/\r\n/g, "\n").trim();
  const fields =
    document.json &&
    typeof document.json === "object" &&
    !Array.isArray(document.json)
      ? document.json
      : { markdown: text };
  const key =
    "smartcrawl:history:" +
    hash(JSON.stringify([identity(meta), option.tag ?? ""]));
  const data = JSON.stringify({ time: new Date().toISOString(), text, fields });
  if (Buffer.byteLength(data) > MAX_BYTES)
    throw new Error("Change tracking snapshot exceeds 2 MiB");
  const raw = await redis.call("SET", key, data, "EX", 30 * DAY, "GET");
  const previous =
    typeof raw === "string" ? snapshot.parse(JSON.parse(raw)) : null;
  const tracking: NonNullable<Document["changeTracking"]> = {
    previousScrapeAt: previous?.time ?? null,
    changeStatus: !previous
      ? "new"
      : previous.text === text
        ? "same"
        : "changed",
    contentHash: hash(text),
    visibility: meta.internalOptions.urlInvisibleInCurrentCrawl
      ? "hidden"
      : "visible",
  };
  if (option.modes.includes("git-diff"))
    tracking.diff = previous ? diff(previous.text, text) : null;
  if (option.modes.includes("json")) {
    const keys = new Set([
      ...Object.keys(previous?.fields ?? {}),
      ...Object.keys(fields),
    ]);
    tracking.json = Object.fromEntries(
      Array.from(keys, name => [
        name,
        {
          previous:
            previous && Object.hasOwn(previous.fields, name)
              ? previous.fields[name]
              : null,
          current: Object.hasOwn(fields, name) ? fields[name] : null,
        },
      ]),
    );
  }
  document.changeTracking = tracking;
}
