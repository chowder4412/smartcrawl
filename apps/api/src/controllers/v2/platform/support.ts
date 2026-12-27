import { z } from "zod";
import { config } from "../../../config";
import { service } from "../../../service";
import { recentJobs } from "../local-activity";
import { hasModel, readAgent } from "./agents";
import { endpoint, uuid } from "./http";

const input = z.object({
  question: z.string().trim().min(1).max(4000),
  rationale: z.string().max(2000).optional(),
  jobId: uuid.optional(),
});
async function diagnose(team: string, id: string) {
  const match = (await recentJobs(team)).find((j) => j.id === id);
  if (!match) {
    const run = await readAgent(team, id);
    return { endpoint: "agent", state: run.status, hint: run.code ?? "" };
  }
  if (match.endpoint === "scrape") {
    const store = service.modules.jobStore;
    const owner = await store.owner(id, "scrape");
    if (
      owner &&
      (owner.matchesTeam ? owner.matchesTeam(team) : owner.teamId === team) &&
      (!owner.expiresAtMs || owner.expiresAtMs > Date.now())
    ) {
      const job = await store.read(id, "scrape");
      if (job) return { endpoint: match.endpoint, state: job.state, hint: job.error ?? "" };
    }
  }
  return { endpoint: match.endpoint, state: "recorded", hint: "" };
}
export const askSupport = endpoint(async (req, team) => {
  const start = Date.now();
  const { question, rationale, jobId } = input.parse(req.body);
  const info = jobId ? await diagnose(team, jobId) : null;
  const context = [question, rationale, info?.hint].join(" ").toLowerCase();
  const validation = info ? { endpoint: info.endpoint, state: info.state } : null;
  const reply = (
    answer: string,
    confidence: "high" | "medium" | "low",
    fixParameters: object | null = null,
  ) => ({
    answer,
    confidence,
    fixParameters,
    validation,
    feedback: confidence === "low" ? { requested: ["endpoint", "status", "errorCode"] } : null,
    durationMs: Date.now() - start,
  });
  if (info?.state === "completed")
    return reply(
      "The stored " +
        info.endpoint +
        " job completed. Check the returned data and the client handling the response.",
      "high",
    );
  if (info?.state === "processing")
    return reply("The agent is still running. Poll the agent status before retrying.", "high");
  if (info?.hint === "CANCELLED")
    return reply("This agent was cancelled. Submit a new job to restart it.", "high");
  if (/cache|stale|outdated/.test(context))
    return reply(
      "Request a fresh scrape with maxAge set to zero. Disable writing the response to the cache if needed.",
      "high",
      { maxAge: 0, storeInCache: false },
    );
  if (/\b429\b|rate.limit|concurrency/.test(context))
    return reply(
      "Pause for the Retry-After interval, then resume with fewer concurrent requests. Keys on a team share its request limit.",
      "high",
    );
  if (/timeout|timed out|timeout_error/.test(context))
    return reply(
      "Retry one URL with markdown only. Remove long waits and browser actions to isolate page loading time.",
      "medium",
      { formats: ["markdown"] },
    );
  if (/threat_blocked|classifier_unavailable/.test(context))
    return reply(
      "Review your team's blocked domains and top-level domains. Check that the local risk file is available to the API.",
      "high",
    );
  if (/index_not_configured|catalog/.test(context) && !config.SMARTCRAWL_INDEX_FILE)
    return reply(
      "The local search catalog is disabled. Mount a catalog, set SMARTCRAWL_INDEX_FILE and restart the API.",
      "high",
    );
  if (/\bai\b|extract|summar|llm|agent/.test(context) && !hasModel())
    return reply(
      "No model provider is enabled. Configure Ollama or an OpenAI-compatible provider for AI extraction. For page text, request markdown.",
      "high",
      { formats: ["markdown"] },
    );
  if (
    /browser|playwright/.test(context) &&
    (!config.PLAYWRIGHT_MICROSERVICE_URL || !config.SMARTCRAWL_BROWSER_TOKEN)
  )
    return reply(
      "Browser sessions require a Playwright service URL and the same private browser token on both services.",
      "high",
    );
  return reply(
    (info ? "The " + info.endpoint + " job is " + info.state + ". " : "") +
      "There is too little information to identify a cause. Include the endpoint, HTTP status and error code. Omit credentials and page contents.",
    "low",
  );
});
