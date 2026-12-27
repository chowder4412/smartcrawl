import {withTargets} from "../../../lib/outbound";
import type { RequestHandler } from "express";
import { z } from "zod";
import { db, endpoint, Failure, key, now } from "./http";

import {
  settings,
  verdict,
  loadScores,
  type TargetPolicy,
} from "../../../lib/target-policy";
import type { Request } from "express";
// Carry the effective rules into request and job contexts without accepting
// a client-supplied context or rewriting the team's stored configuration.
export const targetPolicies = new WeakMap<Request, TargetPolicy>();
const stored = settings.extend({ updatedAt: z.string() });
const overrides = settings.omit({ allowRequestOverrides: true }).partial();
const scope = (team: string) => key(team, "policy");
async function policy(team: string) {
  const raw = await db().get(scope(team));
  return raw
    ? { ...stored.parse(JSON.parse(raw)), configured: true }
    : {
        ...settings.parse({ mode: "off" }),
        configured: false,
        updatedAt: null,
      };
}
export const getThreat = endpoint(async (_, team) => ({
  success: true,
  data: await policy(team),
}));
export const putThreat = endpoint(async (req, team) => {
  const data = { ...settings.parse(req.body), updatedAt: now() };
  await db().set(scope(team), JSON.stringify(data));
  return { success: true, data: { ...data, configured: true } };
});
export async function checkTargets(
  team: string,
  urls: string[],
  override?: unknown,
) {
  const saved = await policy(team);
  let active: z.infer<typeof settings> = saved;
  if (override !== undefined) {
    if (!saved.allowRequestOverrides)
      throw new Failure(
        403,
        "Request overrides disabled",
        "THREAT_OVERRIDE_DENIED",
      );
    const spec = overrides.parse(override);
    // Only explicit request fields override team defaults, even with schema defaults.
    active = {
      ...saved,
      ...Object.fromEntries(
        Object.entries(spec).filter(([k]) =>
          Object.hasOwn(override as object, k),
        ),
      ),
    };
  }
  if (active.mode === "off") return;
  const scores = await loadScores();
  for (const link of urls) {
    const outcome = verdict(active, link, "crawl", scores);
    if (outcome === "invalid") throw new Failure(400, "Invalid URL");
    if (outcome === "unavailable")
      throw new Failure(
        503,
        "Local risk scores unavailable",
        "CLASSIFIER_UNAVAILABLE",
      );
    if (outcome === "deny")
      throw new Failure(403, "Blocked by team URL policy", "THREAT_BLOCKED");
  }
  return settings.parse({
    mode: active.mode,
    whitelist: active.whitelist,
    blacklist: active.blacklist,
    blockedTlds: active.blockedTlds,
    failurePolicy: active.failurePolicy,
    riskScoreThreshold: active.riskScoreThreshold,
  });
}
export const protectTargets: RequestHandler = async (req, res, next) => {
  const body = req.body;
  if (!req.caller || !body || typeof body !== "object") return next();
  try {
    const links = [
      body.url,
      ...(Array.isArray(body.urls) ? body.urls : []),
    ].filter((x): x is string => typeof x === "string");
    const rules = await checkTargets(
      req.caller.teamId,
      links,
      body.threatProtection,
    );
    if (rules) targetPolicies.set(req, rules);
    delete body.threatProtection;
    return withTargets(rules,()=>next());
  } catch (err) {
    const e =
      err instanceof Failure
        ? err
        : err instanceof z.ZodError
          ? new Failure(400, "Invalid team policy")
          : new Failure(503, "Team policy unavailable", "POLICY_UNAVAILABLE");
    res
      .status(e.status)
      .json({ success: false, code: e.code, error: e.message });
    return;
  }
};
