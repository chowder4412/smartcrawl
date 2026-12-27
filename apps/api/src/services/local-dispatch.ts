import { randomBytes } from "node:crypto";
import type { Request } from "express";

// A job must not contain a reusable team credential. A call to the local
// listener receives one in-process ticket for one verb, path and team.
const tickets = new Map<
  string,
  { team: string; method: string; path: string }
>();
export function takeTicket(req: Request, token: string) {
  const ticket = tickets.get(token);
  if (
    !ticket ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      req.socket.remoteAddress ?? "",
    ) ||
    ticket.method !== req.method ||
    ticket.path !== req.originalUrl
  )
    return undefined;
  tickets.delete(token);
  return ticket.team;
}

export async function dispatch(
  team: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const { config } = await import("../config.js");
  const host =
    config.HOST === "::1"
      ? "[::1]"
      : config.HOST === "localhost"
        ? "localhost"
        : "127.0.0.1";
  if (!/^\/v2\/(scrape|search|crawl)(\/[a-f0-9-]+)?$/.test(path))
    throw new Error("Unsupported internal request");
  const token = randomBytes(32).toString("hex");
  const method = body === undefined ? "GET" : "POST";
  tickets.set(token, { team, path, method });
  try {
    const response = await fetch("http://" + host + ":" + config.PORT + path, {
      method,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(65000)])
        : AbortSignal.timeout(65000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Local API returned HTTP " + response.status);
    }
    const data: unknown = await response.json();
    return data;
  } finally {
    tickets.delete(token);
  }
}
