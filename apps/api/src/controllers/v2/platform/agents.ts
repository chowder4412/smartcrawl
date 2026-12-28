import { randomUUID } from "node:crypto";
import {
  infer,
  schema,
  whileActive,
  type CollectedPage,
} from "../../../lib/agent-inference";
import { z } from "zod";
import { config } from "../../../config";
import { getModel } from "../../../lib/generic-ai";
import { service } from "../../../service";
import { dispatch } from "../../../services/local-dispatch";
import {
  absent,
  db,
  decode,
  endpoint,
  Failure,
  key,
  now,
  unsupported,
  url,
  uuid,
} from "./http";
import { jobs } from "./jobs";

export const hasModel = () =>
  Boolean(
    service.llmProviders
      .get(config.OLLAMA_BASE_URL?.trim() ? "ollama" : "openai")
      ?.enabled(),
  );
const options = z.strictObject({
  urls: z.array(url).max(5).default([]),
  prompt: z.string().trim().min(1).max(6000),
  maxCredits: z.int().positive().max(10000).default(5),
  strictConstrainToURLs: z.boolean().default(false),
  mode: z.enum(["collect", "chat", "extract"]).default("extract"),
  schema: schema.optional(),
  zeroDataRetention: z.boolean().optional(),
  safe: z.boolean().optional(),
  origin: z.string().max(100).optional(),
  integration: z.string().max(100).optional(),
});
const row = z.object({
  id: uuid,
  createdAt: z.string(),
  expiresAt: z.string(),
  options,
  status: z.enum(["processing", "completed", "failed"]),
  data: z.record(z.string(), z.unknown()).optional(),
  error: z.string().optional(),
  code: z.string().optional(),
  creditsUsed: z.number(),
  finishedAt: z.string().optional(),
  snapshotId: uuid.optional(),
  modelStartedAt: z.string().optional(),
});
type Run = z.infer<typeof row>;
const store = (team: string, id: string) =>
  key(team, "agent:" + uuid.parse(id));
export const readAgent = async (team: string, id: string) =>
  decode(row, await db().get(store(team, id)));
const listKey = (team: string) => key(team, "agents");
// Compare the previous revision so that a worker cannot overwrite cancellation.
async function replace(team: string, old: Run, next: Run) {
  return (
    (await db().eval(
      "if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL') return 1",
      1,
      store(team, old.id),
      JSON.stringify(old),
      JSON.stringify(row.parse(next)),
    )) === 1
  );
}
export const createAgent = endpoint(async (req, team) => {
  const opts = options.parse(req.body);
  if (opts.safe !== undefined) unsupported("Agent safety presets");
  if (opts.zeroDataRetention)
    unsupported("Zero retention for asynchronous jobs");
  if (opts.mode === "collect" && opts.schema)
    unsupported("AI schemas in collection mode");
  if (
    !opts.urls.length &&
    (opts.mode === "collect" || opts.strictConstrainToURLs)
  )
    throw new Failure(400, "Provide at least one URL");
  if (opts.mode !== "collect" && !hasModel())
    throw new Failure(
      503,
      "Configure a local model or use collect mode with URLs",
      "LLM_NOT_CONFIGURED",
    );
  const id = randomUUID(),
    stamp = Date.now();
  const created = row.parse({
    id,
    options: opts,
    createdAt: new Date(stamp).toISOString(),
    expiresAt: new Date(stamp + 86400000).toISOString(),
    status: "processing",
    creditsUsed: 0,
  });
  const list = listKey(team);
  const ok = await db().eval(
    "redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ARGV[1]-86400000) if redis.call('ZCARD',KEYS[1])>=100 then return 0 end redis.call('ZADD',KEYS[1],ARGV[1],ARGV[2]) redis.call('EXPIRE',KEYS[1],86400) redis.call('SET',KEYS[2],ARGV[3],'EX',86400) return 1",
    2,
    list,
    store(team, id),
    stamp,
    id,
    JSON.stringify(created),
  );
  if (!ok)
    throw new Failure(429, "Daily agent capacity reached", "AGENT_LIMIT");
  try {
    await jobs().add("agent", { team, id }, { jobId: id });
  } catch (e) {
    await db().multi().del(store(team, id)).zrem(list, id).exec();
    throw e;
  }
  return { success: true, id, threadId: id, threadTurn: 1 };
});
export const listAgents = endpoint(async (req, team) => {
  const before = z.string().datetime().optional().parse(req.query.before);
  const ids = await db().zrevrangebyscore(
    listKey(team),
    before ? "(" + Date.parse(before) : "+inf",
    Date.now() - 86400000,
    "LIMIT",
    0,
    21,
  );
  const rows = ids.length
    ? (await db().mget(...ids.map(id => store(team, id)))).flatMap(raw =>
        raw ? [decode(row, raw)] : [],
      )
    : [];
  const agents = rows
    .slice(0, 20)
    .map(({ id, createdAt, status, options }) => ({
      id,
      createdAt,
      status,
      options,
    }));
  return {
    success: true,
    agents,
    next: rows.length > 20 ? agents[19].createdAt : undefined,
  };
});
export const agentStatus = endpoint(async (req, team) => {
  const { options, ...r } = await readAgent(team, uuid.parse(req.params.id));
  return {
    success: true,
    ...r,
    threadId: r.id,
    threadTurn: 1,
    mode: options.mode,
  };
});
export const cancelAgent = endpoint(async (req, team) => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await readAgent(team, uuid.parse(req.params.id));
    if (r.status !== "processing") break;
    if (
      await replace(team, r, {
        ...r,
        status: "failed",
        error: "Cancelled",
        code: "CANCELLED",
        finishedAt: now(),
      })
    )
      return { success: true };
  }
  throw new Failure(409, "Agent is no longer cancellable", "AGENT_FINISHED");
});
export const agentTrace = endpoint(async (req, team) => {
  const r = await readAgent(team, uuid.parse(req.params.id));
  const events: object[] = [];
  function event(type: string, extra: object = {}) {
    events.push({
      schemaVersion: 1,
      eventId: r.id + "-" + events.length,
      runId: r.id,
      occurredAt: events.length ? r.finishedAt : r.createdAt,
      producerSequence: events.length + 1,
      agent: { id: r.id, role: "orchestrator", name: "Smartcrawl" },
      type,
      ...extra,
    });
  }
  event("run.started");
  if (r.modelStartedAt)
    event("progress.reported", {
      occurredAt: r.modelStartedAt,
      phase: "finalizing",
      message: "Preparing structured output from collected pages.",
    });
  if (r.snapshotId)
    event("artifact.updated", {
      artifact: {
        kind: "json",
        artifactId: r.id,
        snapshotId: r.snapshotId,
        change: "init",
      },
    });
  if (r.finishedAt)
    event("run.finished", {
      outcome:
        r.code === "CANCELLED" ? "cancelled" : r.error ? "failed" : "succeeded",
      error: r.error
        ? { message: r.error, code: r.code, source: "agent", retryable: false }
        : null,
    });
  return {
    success: true,
    id: r.id,
    events,
    creditsUsed: r.creditsUsed,
    activeBrowserSessions: [],
  };
});
export const agentSnapshot = endpoint(async (req, team) => {
  const r = await readAgent(team, uuid.parse(req.params.id));
  if (!r.snapshotId || r.snapshotId !== req.params.snapshotId) return absent();
  return {
    success: true,
    id: r.id,
    snapshotId: r.snapshotId,
    snapshot: JSON.stringify(r.data),
  };
});

export async function reserveModelCall(team: string) {
  const daily = key(team, "inference:" + now().slice(0, 10));
  return (
    ((await db().eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],172800) end; return n",
      1,
      daily,
    )) as number) <= config.SMARTCRAWL_MODEL_CALLS_PER_DAY
  );
}
export async function runAgent(team: string, id: string) {
  let r = await readAgent(team, id);
  if (r.status !== "processing") return;
  const opts = r.options,
    signal = AbortSignal.timeout(120000);
  try {
    let urls = [...new Set(opts.urls)];
    if (!urls.length) {
      const search = z
        .object({
          data: z.object({ web: z.array(z.object({ url: z.string() })) }),
        })
        .parse(
          await dispatch(
            team,
            "/v2/search",
            { query: opts.prompt, limit: 3 },
            signal,
          ),
        );
      urls = search.data.web
        .map(x => x.url)
        .filter(x => url.safeParse(x).success);
    }
    if (!urls.length) throw new Error("No results");
    const pages: CollectedPage[] = [];
    for (const link of urls.slice(0, Math.min(5, opts.maxCredits))) {
      const next = { ...r, creditsUsed: r.creditsUsed + 1 };
      if (!(await replace(team, r, next))) return;
      r = next;
      const result = z
        .object({ data: z.object({ markdown: z.string() }) })
        .parse(
          await dispatch(
            team,
            "/v2/scrape",
            { url: link, formats: ["markdown"] },
            signal,
          ),
        );
      pages.push({
        url: link,
        markdown: result.data.markdown.slice(0, 12000),
        truncated: result.data.markdown.length > 12000,
      });
    }
    if ((await readAgent(team, id)).status !== "processing") return;
    let data: Record<string, unknown> = { pages };
    if (opts.mode !== "collect") {
      const next = { ...r, modelStartedAt: now() };
      if (!(await replace(team, r, next))) return;
      r = next;
      if (!(await reserveModelCall(team))) {
        await replace(team, r, {
          ...r,
          status: "failed",
          error: "Daily model call limit reached",
          code: "MODEL_LIMIT",
          finishedAt: now(),
        });
        return;
      }
      data = await whileActive(
        signal,
        async () => (await readAgent(team, id)).status === "processing",
        active =>
          infer(
            getModel("gpt-4o-mini", undefined, { teamId: team }),
            opts,
            pages,
            active,
          ),
      );
    }
    await replace(team, r, {
      ...r,
      status: "completed",
      data,
      snapshotId: randomUUID(),
      finishedAt: now(),
    });
  } catch {
    await replace(team, r, {
      ...r,
      status: "failed",
      error: "Research could not be completed",
      code: signal.aborted ? "TIMEOUT" : "RESEARCH_FAILED",
      finishedAt: now(),
    });
  }
}
