import { readFile } from "node:fs/promises";
import { z } from "zod";
import { config } from "../config";
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
  );
const list = z.array(domain).max(250);
const score = z.int().min(0).max(100);
export const settings = z.strictObject({
  mode: z.enum(["normal", "off"]),
  blacklist: list.default([]),
  whitelist: list.default([]),
  blockedTlds: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9-]{1,63}$/),
    )
    .max(100)
    .default([]),
  failurePolicy: z.enum(["open", "closed"]).default("closed"),
  riskScoreThreshold: score.default(70),
  allowRequestOverrides: z.boolean().default(false),
});

export type TargetPolicy = z.infer<typeof settings>;
type Scores = Record<string, number> | null;
const ratingMap = z.record(
  domain.refine(value => !value.includes("*")),
  score,
);
export function parseRatings(raw: string) {
  const values = JSON.parse(raw);
  if (values && typeof values.scores === "object") {
    const record = z
      .strictObject({
        scores: ratingMap,
        expiresAt: z.iso.datetime({ offset: true }),
        source: z.string().max(256).optional(),
      })
      .parse(values);
    const expiresAt = Date.parse(record.expiresAt);
    if (expiresAt <= Date.now()) throw new Error("Stale risk ratings");
    return { scores: record.scores, expiresAt };
  }
  return { scores: ratingMap.parse(values), expiresAt: Infinity };
}
let loading: Promise<ReturnType<typeof parseRatings> | null> | undefined;
let refresh = 0;
export async function loadScores(): Promise<Scores> {
  if (!config.SMARTCRAWL_RISK_FILE) return null;
  if (Date.now() >= refresh) {
    refresh = Date.now() + 30000;
    loading = readFile(config.SMARTCRAWL_RISK_FILE, {
      encoding: "utf8",
      signal: AbortSignal.timeout(2000),
    })
      .then(parseRatings)
      .catch(() => null);
  }
  const snapshot = await loading;
  return snapshot && Date.now() < snapshot.expiresAt ? snapshot.scores : null;
}
const hit = (patterns: string[], host: string) =>
  patterns.some(p =>
    p.startsWith("*.") ? host.endsWith(p.slice(1)) : host === p,
  );
type Phase = "map" | "crawl";
export function verdict(
  active: TargetPolicy,
  raw: string,
  phase: Phase,
  scores: Scores,
) {
  const input = raw.trim();
  const url = URL.parse(input.includes("://") ? input : "https://" + input);
  if (!url || !["http:", "https:"].includes(url.protocol)) return "invalid";
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (hit(active.whitelist, host)) return "allow";
  if (
    hit(active.blacklist, host) ||
    active.blockedTlds.includes(host.split(".").at(-1)!)
  )
    return "deny";
  if (phase === "map") return "allow";
  if (!scores)
    return active.failurePolicy === "closed" ? "unavailable" : "allow";
  return (Object.hasOwn(scores, host) ? scores[host] : 0) >=
    active.riskScoreThreshold
    ? "deny"
    : "allow";
}
// Per the archive, map results use domain rules only. Discovered crawl URLs
// also use the operator's scores. An unavailable closed classifier skips the URL.
export async function filterTargets(
  rules: unknown,
  links: string[],
  phase: Phase,
  ratings?: Scores,
) {
  if (!rules || !links.length) return links;
  const active = settings.parse(rules);
  if (active.mode === "off") return links;
  const scores =
    phase === "map"
      ? null
      : ratings === undefined
        ? await loadScores()
        : ratings;
  return links.filter(link => verdict(active, link, phase, scores) === "allow");
}
