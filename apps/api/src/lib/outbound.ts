import { AsyncLocalStorage } from "node:async_hooks";
import { fetch, Headers, type RequestInit, type Response } from "undici";
import { loadScores, verdict, type TargetPolicy } from "./target-policy";
import { isPrivateTargetUrl } from "./privateTarget";
import { config } from "../config";

const context = new AsyncLocalStorage<TargetPolicy>();
export function withTargets<T>(
  rules: TargetPolicy | undefined,
  run: () => T,
): T {
  return rules ? context.run(rules, run) : run();
}
export const currentTargets = () => context.getStore();
export class OutboundRefusal extends Error {
  constructor() {
    super("Outbound request refused by the destination policy");
  }
}

export async function assertDestination(url: URL) {
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (!config.ALLOW_LOCAL_WEBHOOKS && isPrivateTargetUrl(url))
  )
    throw new OutboundRefusal();
  const policy = currentTargets();
  if (
    policy &&
    verdict(policy, url.href, "crawl", await loadScores()) !== "allow"
  )
    throw new OutboundRefusal();
}

// Send a bounded, precompiled view to the separate Playwright process.
// No URLs or scores are sent to a third-party service.
export async function browserRules(policy = currentTargets()) {
  if (!policy || policy.mode === "off") return undefined;
  const ratings = await loadScores();
  const denied = ratings
    ? Object.keys(ratings).filter(
        host => ratings[host] >= policy.riskScoreThreshold,
      )
    : [];
  const shape = {
    whitelist: policy.whitelist,
    blacklist: [...policy.blacklist, ...denied],
    blockedTlds: policy.blockedTlds,
    denyUnknown: ratings
      ? policy.riskScoreThreshold === 0
      : policy.failurePolicy === "closed",
  };
  if (Buffer.byteLength(JSON.stringify(shape)) > 48000)
    throw new OutboundRefusal();
  return shape;
}

// Bodyless GET/HEAD requests only. The caller's secure dispatcher still enforces
// socket address restrictions and TLS on every hop.
export async function guardedFetch(
  raw: string,
  init: RequestInit = {},
  sign?: (url: URL) => Promise<Record<string, string>>,
): Promise<Response> {
  if (init.body || !["GET", "HEAD"].includes(init.method ?? "GET"))
    throw new Error("Expected GET or HEAD");
  let url = new URL(raw);
  let headers = init.headers;
  for (let i = 0; ; i++) {
    await assertDestination(url);
    const outgoing = new Headers(headers);
    if (sign) {
      if ((init.method ?? "GET") !== "GET")
        throw new Error("Only GET can be signed");
      for (const [name, value] of Object.entries(await sign(url)))
        outgoing.set(name, value);
    }
    const response = await fetch(url.href, {
      ...init,
      headers: outgoing,
      redirect: "manual",
    });
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location)
      return response;
    await response.body?.cancel();
    if (i >= 9) throw new Error("Redirect limit exceeded");
    const next = new URL(location, url);
    if (next.origin !== url.origin) headers = undefined;
    url = next;
  }
}
