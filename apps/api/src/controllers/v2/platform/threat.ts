import type { RequestHandler } from "express";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { config } from "../../../config";
import { db, endpoint, Failure, key, now } from "./http";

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
const settings = z.strictObject({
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
const stored = settings.extend({ updatedAt: z.string() });
const overrides = settings.omit({ allowRequestOverrides: true }).partial();
const scope = (team: string) => key(team, "policy");
async function policy(team: string) {
  const raw = await db().get(scope(team));
  return raw
    ? { ...stored.parse(JSON.parse(raw)), configured: true }
    : { ...settings.parse({ mode: "off" }), configured: false, updatedAt: null };
}
export const getThreat = endpoint(async (_, team) => ({ success: true, data: await policy(team) }));
export const putThreat = endpoint(async (req, team) => {
  const data = { ...settings.parse(req.body), updatedAt: now() };
  await db().set(scope(team), JSON.stringify(data));
  return { success: true, data: { ...data, configured: true } };
});
let scores: Promise<Record<string, number>> | undefined;
async function risk(host: string) {
  if (!config.SMARTCRAWL_RISK_FILE) return undefined;
  scores ??= readFile(config.SMARTCRAWL_RISK_FILE, "utf8").then((s) =>
    z.record(domain, score).parse(JSON.parse(s)),
  );
  try {
    const map = await scores;
    return Object.hasOwn(map, host) ? map[host] : 0;
  } catch {
    scores = undefined;
    return undefined;
  }
}
const hit = (values: string[], host: string) =>
  values.some((p) => (p.startsWith("*.") ? host.endsWith(p.slice(1)) : host === p));
export async function checkTargets(team: string, urls: string[], override?: unknown) {
  const saved = await policy(team);
  let active: z.infer<typeof settings> = saved;
  if (override !== undefined) {
    if (!saved.allowRequestOverrides)
      throw new Failure(403, "Request overrides disabled", "THREAT_OVERRIDE_DENIED");
    const spec = overrides.parse(override);
    // Only explicit request fields override team defaults, even with schema defaults.
    active = {
      ...saved,
      ...Object.fromEntries(
        Object.entries(spec).filter(([k]) => Object.hasOwn(override as object, k)),
      ),
    };
  }
  if (active.mode === "off") return;
  for (const raw of urls) {
    const input = raw.trim();
    const parsed = URL.parse(input.includes("://") ? input : "https://" + input);
    if (!parsed) throw new Failure(400, "Invalid URL");
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    if (hit(active.whitelist, host)) continue;
    const deny = () => {
      throw new Failure(403, "Blocked by team URL policy", "THREAT_BLOCKED");
    };
    if (hit(active.blacklist, host) || active.blockedTlds.includes(host.split(".").at(-1)!)) deny();
    const rating = await risk(host);
    if (rating === undefined && active.failurePolicy === "closed")
      throw new Failure(503, "Local risk scores unavailable", "CLASSIFIER_UNAVAILABLE");
    if (rating !== undefined && rating >= active.riskScoreThreshold) deny();
  }
}
export const protectTargets: RequestHandler = async (req, res, next) => {
  const body = req.body;
  if (!req.caller || !body || typeof body !== "object") return next();
  try {
    const links = [body.url, ...(Array.isArray(body.urls) ? body.urls : [])].filter(
      (x): x is string => typeof x === "string",
    );
    await checkTargets(req.caller.teamId, links, body.threatProtection);
    delete body.threatProtection;
  } catch (err) {
    const e =
      err instanceof Failure
        ? err
        : err instanceof z.ZodError
          ? new Failure(400, "Invalid team policy")
          : new Failure(503, "Team policy unavailable", "POLICY_UNAVAILABLE");
    res.status(e.status).json({ success: false, code: e.code, error: e.message });
    return;
  }
  next();
};
