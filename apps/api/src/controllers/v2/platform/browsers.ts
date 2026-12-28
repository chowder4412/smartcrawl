import { browserRules } from "../../../lib/outbound";
import { z } from "zod";
import { config } from "../../../config";
import { seal, unseal } from "./secrets";
import { checkTargets } from "./threat";
import {
  key,
  db,
  Failure,
  absent,
  endpoint,
  unsupported,
  url,
  uuid,
} from "./http";

const profileName = z.string().trim().min(1).max(128);
const create = z.strictObject({
  ttl: z.int().min(30).max(3600).default(300),
  activityTtl: z.int().min(10).max(3600).optional(),
  profile: z
    .strictObject({ name: profileName, saveChanges: z.boolean().default(true) })
    .optional(),
  blockAds: z.boolean().optional(),
  streamWebView: z.boolean().optional(),
  location: z.unknown().optional(),
  origin: z.string().max(100).optional(),
  integration: z.string().max(100).optional(),
});
const selector = z.string().trim().min(1).max(512);
const action = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("goto"), url }),
  z.strictObject({ type: z.literal("click"), selector }),
  z.strictObject({ type: z.literal("value"), selector }),
  z.strictObject({
    type: z.literal("fill"),
    selector,
    text: z.string().max(8192),
  }),
  z.strictObject({ type: z.literal("press"), key: z.string().max(32) }),
  z.strictObject({ type: z.literal("text"), selector: selector.optional() }),
  z.strictObject({
    type: z.literal("wait"),
    milliseconds: z.int().min(0).max(5000),
  }),
  z.strictObject({ type: z.enum(["snapshot", "title", "url", "screenshot"]) }),
]);

// Parse a deliberately small command grammar. Never pass text to a language runtime.
export function parseCommands(code: string) {
  return z
    .array(action)
    .min(1)
    .max(12)
    .parse(
      code
        .trim()
        .split(/\r?\n/)
        .map(line => {
          const s = line
            .trim()
            .replace(/^await\s+/, "")
            .replace(/;$/, "")
            .replace(/^agent-browser\s+/, "");
          if (
            [
              "page.title()",
              "print(await page.title())",
              "console.log(await page.title())",
              "get title",
            ].includes(s)
          )
            return { type: "title" };
          if (["page.url", "page.url()", "get url"].includes(s))
            return { type: "url" };
          if (
            [
              "snapshot",
              "snapshot -i",
              "get text body",
              "page.content()",
            ].includes(s)
          )
            return { type: "snapshot" };
          if (s === "screenshot") return { type: "screenshot" };
          const call =
            /^page\.(goto|click|inner_text|innerText)\((['"])([^'"]+)\2\)$/.exec(
              s,
            );
          if (call)
            return call[1] === "goto"
              ? { type: "goto", url: call[3] }
              : {
                  type: call[1] === "click" ? "click" : "text",
                  selector: call[3],
                };
          const cmd = /^(open|click|press|get text) (.+)$/.exec(s);
          if (cmd) {
            const arg = cmd[2].replace(/^['"]|['"]$/g, "");
            if (cmd[1] === "open") return { type: "goto", url: arg };
            if (cmd[1] === "press") return { type: "press", key: arg };
            return {
              type: cmd[1] === "click" ? "click" : "text",
              selector: arg,
            };
          }
          return unsupported("Arbitrary code execution");
        }),
    );
}
const execute = z.strictObject({
  actions: z.array(action).min(1).max(12).optional(),
  code: z.string().trim().min(1).max(16384).optional(),
  language: z.enum(["node", "python", "bash"]).optional(),
  timeout: z.int().min(1).max(60).default(30),
  origin: z.string().max(100).optional(),
  integration: z.string().max(100).optional(),
  prompt: z.string().optional(),
});
function actions(raw: unknown) {
  const data = execute.parse(raw);
  if (data.prompt) unsupported("Browser AI prompts");
  if (Boolean(data.code) === Boolean(data.actions))
    throw new Failure(400, "Provide actions or code");
  return {
    actions: data.actions ?? parseCommands(data.code!),
    timeout: data.timeout,
  };
}

async function authorizeNavigation(
  team: string,
  command: ReturnType<typeof actions>,
  source?: string,
) {
  const links = command.actions.flatMap(a =>
    a.type === "goto" ? [a.url] : [],
  );
  if (source) links.push(source);
  if (links.length) await checkTargets(team, links);
}
async function call(team: string, op: string, args: object = {}) {
  const token = config.SMARTCRAWL_BROWSER_TOKEN;
  if (!config.PLAYWRIGHT_MICROSERVICE_URL || !token || token.length < 32)
    throw new Failure(
      503,
      "Browser service not configured",
      "BROWSER_UNAVAILABLE",
    );
  const target = new URL(
    "/internal/sessions",
    config.PLAYWRIGHT_MICROSERVICE_URL,
  );
  const targetRules =
    op === "create" || op === "execute"
      ? await browserRules(await checkTargets(team, []))
      : undefined;
  const r = await fetch(target, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify({ team, op, targetRules, ...args }),
    signal: AbortSignal.timeout(70000),
  });
  if (!r.ok) {
    await r.body?.cancel();
    if (r.status === 404) return absent();
    if (r.status === 409 || r.status === 429)
      throw new Failure(
        r.status,
        "Browser capacity or session busy",
        "BROWSER_BUSY",
      );
    if (r.status === 400 || r.status === 422)
      throw new Failure(
        r.status,
        "Browser action refused or failed",
        "ACTION_FAILED",
      );
    throw new Failure(
      503,
      "Browser service unavailable",
      "BROWSER_UNAVAILABLE",
    );
  }
  return r.json();
}
export const createBrowser = endpoint(async (req, team) => {
  const options = create.parse(req.body ?? {});
  if (options.location) unsupported("Browser location routing");
  if (options.streamWebView === true || options.blockAds === false)
    unsupported("Browser live streaming or disabling ad blocking");
  return call(team, "create", { options });
});
export const listBrowsers = endpoint((req, team) =>
  call(team, "list", {
    status: z.enum(["active", "destroyed"]).optional().parse(req.query.status),
  }),
);
export const executeBrowser = endpoint(async (req, team) => {
  const command = actions(req.body);
  await authorizeNavigation(team, command);
  return call(team, "execute", { id: uuid.parse(req.params.id), ...command });
});
export const stopBrowser = endpoint((req, team) =>
  call(team, "stop", { id: uuid.parse(req.params.id) }),
);
export const profiles = endpoint((_, team) => call(team, "profiles"));
export const deleteProfile = endpoint((req, team) =>
  call(team, "deleteProfile", { name: profileName.parse(req.params.name) }),
);
export const scrapeInteract = endpoint(async (req, team) => {
  const id = uuid.parse(req.params.id);
  const command = actions(req.body);
  const scope = key(team, "handoff:" + id);
  const value = await db().get(scope);
  if (!value) return absent();
  const source = unseal(scope, value);
  if (!source) return absent();
  const retained = source === "retained";
  const reload = retained ? undefined : url.parse(source);
  await authorizeNavigation(team, command, reload);
  const response = await call(team, "execute", {
    id: "scrape-" + id,
    source: reload,
    ...command,
  });
  return {
    ...z.looseObject({ success: z.literal(true) }).parse(response),
    handoff: retained ? "retained" : "reloaded",
  };
});
export const stopScrapeInteract = endpoint(async (req, team) => {
  const id = uuid.parse(req.params.id);
  const result = await call(team, "stop", { id: "scrape-" + id });
  await db().del(key(team, "handoff:" + id));
  return result;
});
export async function discardRetained(team: string, id: string) {
  await call(team, "stop", { id: "scrape-" + id }).catch(() => {});
}

// One authenticated frame per request. Session execution already serializes
// access, checks team ownership, and bounds operation time by session expiry.
export const browserView: import("express").RequestHandler = async (
  req,
  res,
  next,
) => {
  res.setHeader("Cache-Control", "private, no-store");
  await endpoint(async (_, team) => {
    const result = await call(team, "execute", {
      id: uuid.parse(req.params.id),
      actions: [{ type: "screenshot" }],
      timeout: 10,
    });
    const { stdout } = z
      .object({ stdout: z.string().min(4).max(1500000) })
      .parse(result);
    const bytes = Buffer.from(stdout, "base64");
    if (bytes.readUInt16BE(bytes.length - 2) !== 0xffd9)
      throw new Failure(422, "Frame too large");
    res.type("image/jpeg").send(bytes);
  })(req, res, next);
};

// A synchronous scrape may bypass the durable job store. Retain only a short-lived,
// encrypted URL, scoped to the team which actually received the scrape response.
export async function rememberHandoff(
  team: string,
  id: string,
  link: string,
  retained = false,
) {
  if (
    !config.SMARTCRAWL_BROWSER_TOKEN ||
    !config.SMARTCRAWL_STORAGE_KEY ||
    !url.safeParse(link).success
  ) {
    if (retained) throw new Error("Browser handoff unavailable");
    return;
  }
  const scope = key(team, "handoff:" + id);
  await db().set(
    scope,
    seal(scope, retained ? "retained" : link),
    "EX",
    retained ? 300 : 900,
  );
}
