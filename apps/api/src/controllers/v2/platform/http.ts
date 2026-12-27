import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { config } from "../../../config";
import { isPrivateTargetUrl } from "../../../lib/privateTarget";
import { getRedisConnection } from "../../../services/queue-service";
import { logger } from "../../../lib/logger";

export const db = getRedisConnection;
export const now = () => new Date().toISOString();
export const key = (team: string, part: string) =>
  "smartcrawl:ops:" + encodeURIComponent(team) + ":" + part;
export const uuid = z.uuid();
export const url = z
  .url({ protocol: /^https?$/ })
  .max(4096)
  .refine(value => {
    const u = new URL(value);
    return (
      !u.username &&
      !u.password &&
      (config.ALLOW_LOCAL_WEBHOOKS === true || !isPrivateTargetUrl(u))
    );
  });
export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "BAD_REQUEST",
  ) {
    super(message);
  }
}
export function absent(): never {
  throw new Failure(404, "Resource not found", "NOT_FOUND");
}
export function unsupported(option: string): never {
  throw new Failure(
    422,
    option + " is not supported by this deployment",
    "UNSUPPORTED_OPTION",
  );
}
export function endpoint(
  fn: (req: Request, team: string) => Promise<unknown>,
): RequestHandler {
  return async (req, res) => {
    const team = req.caller?.teamId;
    if (!team) {
      res.status(401).json({ success: false, error: "Unauthorized" });
      return;
    }
    try {
      const result = await fn(req, team);
      res.json(result);
    } catch (e) {
      if (e instanceof z.ZodError) {
        res
          .status(400)
          .json({
            success: false,
            code: "BAD_REQUEST",
            error: "Invalid request",
            fields: e.issues.map(i => i.path.join(".")).slice(0, 10),
          });
      } else if (e instanceof Failure) {
        res
          .status(e.status)
          .json({ success: false, code: e.code, error: e.message });
      } else {
        logger.warn("Platform operation unavailable", {
          route: req.route?.path,
          kind: e instanceof Error ? e.name : "unknown",
        });
        res
          .status(503)
          .json({
            success: false,
            error: "Service temporarily unavailable",
            code: "SERVICE_UNAVAILABLE",
          });
      }
    }
  };
}
export function decode<T extends z.ZodType>(
  schema: T,
  value: string | null,
): z.output<T> {
  if (!value) return absent();
  return schema.parse(JSON.parse(value));
}
