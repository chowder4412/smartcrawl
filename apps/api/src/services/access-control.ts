import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request } from "express";
import { z } from "zod";
import type {
  AuthModule,
  AuthResult,
  LimitsModule,
  BillingModule,
} from "../service/modules";
import { noLimits } from "../service/defaults";
import { takeTicket } from "./local-dispatch";

const teamSchema = z.strictObject({
  teamId: z.uuid().toLowerCase(),
  keyHashes: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(10),
  requestsPerMinute: z.int().min(1).max(100_000).default(120),
  concurrency: z.int().min(1).max(1000).default(5),
  maxPages: z.int().min(1).max(100_000).default(500),
});

type Team = z.output<typeof teamSchema>;
type Registry = { byId: Map<string, Team>; byHash: Map<string, Team> };

export function parseTeams(raw: string): Registry {
  const byId = new Map<string, Team>();
  const byHash = new Map<string, Team>();
  try {
    const teams = z.array(teamSchema).min(1).max(10_000).parse(JSON.parse(raw));
    for (const team of teams) {
      if (byId.has(team.teamId)) {
        throw new Error();
      }
      byId.set(team.teamId, team);
      for (const hash of team.keyHashes) {
        if (byHash.has(hash)) {
          throw new Error();
        }
        byHash.set(hash, team);
      }
    }
    return { byId, byHash };
  } catch {
    // Do not include validation inputs in startup logs.
    throw new Error("Invalid Smartcrawl key registry");
  }
}

type Deployment = {
  HOST: string;
  SMARTCRAWL_ALLOW_UNAUTHENTICATED?: boolean;
  SMARTCRAWL_API_KEYS_FILE?: string;
  ENV?: string;
  NODE_ENV?: string;
  IS_PRODUCTION?: boolean;
  ALLOW_LOCAL_WEBHOOKS?: boolean;
  ADMIN_INTERNAL_PORT?: number;
  BULL_AUTH_KEY?: string;
  BULL_AUTH_KEY_PREVIOUS?: string;
  BULL_AUTH_KEY_PATH_ROUTES?: boolean;
  PARSE_UPLOAD_REF_SECRET?: string;
  PARSE_UPLOAD_PUBLIC_BASE_URL?: string;
};

export function validateDeployment(env: Deployment) {
  const production =
    env.IS_PRODUCTION ||
    [env.NODE_ENV, env.ENV].some(mode =>
      /^(prod|production)$/i.test(mode ?? ""),
    );
  const local = ["localhost", "127.0.0.1", "::1"].includes(env.HOST);
  if (env.SMARTCRAWL_ALLOW_UNAUTHENTICATED) {
    if (production || !local || env.SMARTCRAWL_API_KEYS_FILE) {
      throw new Error(
        "Unauthenticated mode requires a loopback development listener without a key registry",
      );
    }
  } else if (!env.SMARTCRAWL_API_KEYS_FILE) {
    throw new Error(
      "Configure SMARTCRAWL_API_KEYS_FILE before starting Smartcrawl",
    );
  }
  if (production) {
    if (
      env.ALLOW_LOCAL_WEBHOOKS ||
      env.ADMIN_INTERNAL_PORT !== undefined ||
      env.BULL_AUTH_KEY_PATH_ROUTES
    ) {
      throw new Error(
        "Disable private targets, internal admin listener and URL admin keys in production",
      );
    }
    for (const secret of [
      env.BULL_AUTH_KEY,
      env.BULL_AUTH_KEY_PREVIOUS,
      env.PARSE_UPLOAD_REF_SECRET,
    ]) {
      if (secret && secret.trim().length < 32) {
        throw new Error(
          "Production secrets must contain at least 32 characters",
        );
      }
    }
    if (env.PARSE_UPLOAD_REF_SECRET && !env.PARSE_UPLOAD_PUBLIC_BASE_URL) {
      throw new Error(
        "Set a trusted PARSE_UPLOAD_PUBLIC_BASE_URL for signed uploads in production",
      );
    }
  }
}

// The TTL is attached in the same operation as the first increment. Keys do
// not depend on the clock of an individual API replica or a caller-supplied ID.
const increment = [
  "local n = redis.call('INCR', KEYS[1])",
  "if n == 1 then redis.call('PEXPIRE', KEYS[1], 60000) end",
  "return {n,redis.call('PTTL',KEYS[1])}",
].join("\n");

type Counter = (
  teamId: string,
) => Promise<{ count: number; retryAfter: number }>;
const countRequest: Counter = async teamId => {
  const { admissionRedis } = await import("./admission-redis.js");
  const [count, ttl] = z
    .tuple([z.number(), z.number()])
    .parse(
      await admissionRedis.eval(increment, 1, "smartcrawl:requests:" + teamId),
    );
  return { count, retryAfter: Math.max(1, Math.ceil(ttl / 1000)) };
};

const unauthorized: AuthResult = {
  ok: false,
  refusal: {
    status: 401,
    headers: { "WWW-Authenticate": 'Bearer realm="Smartcrawl"' },
    body: { success: false, error: "Unauthorized: Invalid token" },
  },
};

export function buildAccess(
  registry: Registry,
  counter: Counter = countRequest,
) {
  // The HTTP guard runs before body parsing. The normal route middleware and
  // the WebSocket handler use the same authentication module.
  const admitted = new WeakMap<Request, AuthResult>();
  const auth: AuthModule = {
    async authenticate(req) {
      const prior = admitted.get(req);
      if (prior) {
        return prior;
      }
      const token = /^Bearer ([A-Za-z0-9._~-]{32,256})$/i.exec(
        req.headers.authorization ?? "",
      )?.[1];
      if (!token || (req.headersDistinct?.authorization?.length ?? 1) !== 1) {
        return unauthorized;
      }
      const digest = createHash("sha256").update(token).digest("hex");
      const internal = takeTicket(req, token);
      const team = internal
        ? registry.byId.get(internal)
        : registry.byHash.get(digest);
      if (!team) {
        return unauthorized;
      }
      let window: Awaited<ReturnType<Counter>>;
      try {
        window = await counter(team.teamId);
      } catch {
        return {
          ok: false,
          refusal: {
            status: 503,
            headers: { "Retry-After": "2" },
            body: {
              success: false,
              code: "ADMISSION_UNAVAILABLE",
              error: "Request limits temporarily unavailable",
            },
          },
        };
      }
      if (window.count > team.requestsPerMinute) {
        return {
          ok: false,
          refusal: {
            status: 429,
            headers: { "Retry-After": String(window.retryAfter) },
            body: {
              success: false,
              code: "RATE_LIMIT_EXCEEDED",
              error: "Team request limit exceeded",
            },
          },
        };
      }
      const result: AuthResult = {
        ok: true,
        caller: { teamId: team.teamId },
        headers: {
          "RateLimit-Limit": String(team.requestsPerMinute),
          "RateLimit-Remaining": String(team.requestsPerMinute - window.count),
          "RateLimit-Reset": String(window.retryAfter),
        },
      };
      admitted.set(req, result);
      return result;
    },
  };
  const cap = (teamId: string) => registry.byId.get(teamId)?.concurrency ?? 1;
  const limits: LimitsModule = {
    ...noLimits(),
    concurrency: async ctx => cap(ctx.teamId),
    teamConcurrency: async teamId => cap(teamId),
  };
  const authorize: BillingModule["authorize"] = async input => {
    const team = registry.byId.get(input.caller.teamId);
    if (!team) {
      return {
        ok: false,
        refusal: {
          status: 403,
          body: { success: false, error: "Unknown team" },
        },
      };
    }
    if (
      input.stage !== "preflight" ||
      !["search", "crawl", "batchScrape", "map"].includes(input.operation)
    ) {
      return { ok: true };
    }
    const body = input.state?.req?.rawRequestBody;
    const supplied = body && typeof body === "object" && "limit" in body;
    const units = input.requestedUnits ?? (supplied ? 0 : 1);
    if (
      (supplied || input.operation === "batchScrape") &&
      (units > team.maxPages || !Number.isSafeInteger(units) || units < 1)
    ) {
      return {
        ok: false,
        refusal: {
          status: 400,
          body: {
            success: false,
            code: "REQUEST_LIMIT_EXCEEDED",
            error: "Maximum items per request: " + team.maxPages,
          },
        },
      };
    }
    return {
      ok: true,
      maxUnits: team.maxPages,
      clampedLimit: units > team.maxPages ? team.maxPages : undefined,
    };
  };
  return { auth, limits, authorize };
}

export function deploymentAccess(env: Deployment) {
  validateDeployment(env);
  if (!env.SMARTCRAWL_API_KEYS_FILE) {
    return undefined;
  }
  return buildAccess(
    parseTeams(readFileSync(env.SMARTCRAWL_API_KEYS_FILE, "utf8")),
  );
}
