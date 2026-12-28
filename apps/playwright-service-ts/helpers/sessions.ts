import type {Rules} from "./policy";
import type { Express } from "express";
import type { BrowserContext, Page } from "playwright";
import {
  createHash,
  randomUUID,
  randomBytes,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { mkdir, readdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

type State = Awaited<ReturnType<BrowserContext["storageState"]>>;
type Options = {
  ttl: number;
  activityTtl?: number;
  profile?: { name: string; saveChanges: boolean };
};
type Session = {
  policy:string;
  id: string;
  team: string;
  options: Options;
  page: Page;
  context: BrowserContext;
  started: number;
  last: number;
  busy: boolean;
  closing: boolean;
};
type Action = {
  type: string;
  selector?: string;
  text?: string;
  key?: string;
  url?: string;
  milliseconds?: number;
};
type Profile = { name: string; createdAt: string; savedAt: string; state: State };
const sessions = new Map<string, Session>();
const locks = new Map<string, { team: string; profile?: string }>();
const closed = new Map<
  string,
  { team: string; at: number; meta: ReturnType<typeof describeSession> }
>();
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const directory =
  process.env.SMARTCRAWL_PROFILE_DIR || join(tmpdir(), "smartcrawl-browser-profiles");
const dir = (team: string) => join(directory, hash(team));
const file = (team: string, name: string) => join(dir(team), hash(name) + ".bin");
const stamp = (n: number) => new Date(n).toISOString();
const secret = () =>
  createHash("sha256")
    .update("profile-storage-v1\0" + process.env.SMARTCRAWL_BROWSER_TOKEN)
    .digest();
const current = (s: Session) =>
  Math.min(
    s.started + s.options.ttl * 1000,
    s.last + (s.options.activityTtl ?? s.options.ttl) * 1000,
  );
function describeSession(s: Session) {
  return {
    id: s.id,
    createdAt: stamp(s.started),
    lastActivity: stamp(s.last),
    expiresAt: stamp(current(s)),
    streamWebView: false,
    status: s.closing ? "destroyed" : "active",
  };
}
async function files(team: string) {
  await mkdir(dir(team), { recursive: true, mode: 0o700 });
  return (await readdir(dir(team))).filter((n) => n.endsWith(".bin"));
}
async function load(team: string, filename: string): Promise<Profile | undefined> {
  try {
    const buf = await readFile(filename);
    const decrypt = createDecipheriv("aes-256-gcm", secret(), buf.subarray(0, 12));
    decrypt.setAAD(Buffer.from(team));
    decrypt.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([decrypt.update(buf.subarray(28)), decrypt.final()]).toString(),
    ) as Profile;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}
async function save(s: Session, name: string) {
  const target = file(s.team, name);
  const entries = await files(s.team);
  const before = await load(s.team, target);
  if (!before && entries.length >= 20) throw new Error("Profile capacity exhausted");
  const raw = Buffer.from(
    JSON.stringify({
      name,
      createdAt: before?.createdAt ?? stamp(s.started),
      savedAt: stamp(Date.now()),
      state: await s.context.storageState(),
    }),
  );
  if (raw.length > 1024 * 1024) throw new Error("Profile too large");
  const iv = randomBytes(12);
  const encrypt = createCipheriv("aes-256-gcm", secret(), iv);
  encrypt.setAAD(Buffer.from(s.team));
  const data = Buffer.concat([encrypt.update(raw), encrypt.final()]);
  const temp = target + "." + randomUUID();
  await writeFile(temp, Buffer.concat([iv, encrypt.getAuthTag(), data]), {
    mode: 0o600,
    flag: "wx",
  });
  await rename(temp, target);
}
async function close(s: Session, persist = true) {
  if (s.closing) return;
  s.closing = true;
  try {
    if (persist && s.options.profile?.saveChanges) await save(s, s.options.profile.name);
  } finally {
    await s.context.close().catch(() => {});
    sessions.delete(s.id);
    closed.set(s.id, { team: s.team, at: Date.now(), meta: describeSession(s) });
    if (closed.size > 250) closed.delete(closed.keys().next().value!);
  }
}
async function run(page: Page, actions: Action[], safe: (url: string) => Promise<void>) {
  const output: string[] = [];
  for (const action of actions) {
    const selector = action.selector || "body";
    switch (action.type) {
      case "goto":
        await safe(action.url!);
        await page.goto(action.url!, { waitUntil: "domcontentloaded" });
        output.push(page.url());
        break;
      case "click":
        await page.locator(selector).first().click();
        break;
      case "value":
        output.push((await page.locator(selector).first().inputValue()).slice(0,8192));
        break;
      case "fill":
        await page.locator(selector).first().fill(action.text!);
        break;
      case "press":
        await page.keyboard.press(action.key!);
        break;
      case "wait":
        await page.waitForTimeout(Math.min(action.milliseconds ?? 0, 5000));
        break;
      case "snapshot":
      case "text":
        output.push((await page.locator(selector).first().innerText()).slice(0, 100000));
        break;
      case "title":
        output.push(await page.title());
        break;
      case "url":
        output.push(page.url());
        break;
      case "screenshot":
        output.push((await page.screenshot({ type: "jpeg", quality: 75 })).toString("base64"));
        break;
      default:
        throw new Error("Unsupported action");
    }
  }
  return output.join("\n").slice(0, 1500000);
}

export function authorizedSession(header?:string){
 const token=process.env.SMARTCRAWL_BROWSER_TOKEN;
 if(!token||token.length<32)return false;
 const expected=Buffer.from("Bearer "+token);
 const input=Buffer.from(header??"");
 return input.length===expected.length&&timingSafeEqual(expected,input);
}

export function adoptPage(team:string,id:string,page:Page,context:BrowserContext,rules:Rules|undefined,max:number){
 const owned=[...sessions.values(),...locks.values()].filter(s=>s.team===team);
 if(!team||!/^scrape-[a-f0-9-]{36}$/i.test(id)||sessions.has(id)||locks.has(id)||sessions.size+locks.size>=max||owned.length>=3||page.isClosed())return false;
 const now=Date.now();
 const s:Session={team,id,page,context,options:{ttl:300},started:now,last:now,busy:false,closing:false,policy:JSON.stringify(rules??null)};
 context.on("page",p=>{if(p!==page)void p.close().catch(()=>{});});
 for(const p of context.pages())if(p!==page)void p.close().catch(()=>{});
 sessions.set(id,s);
 page.once("close",()=>{void close(s,false).catch(()=>{});});
 return true;
}

export function mountSessions(
  app: Express,
  create: (state?: State, rules?:Rules) => Promise<{ context: BrowserContext }>,
  safe: (url: string) => Promise<void>,
  max: number,
) {
  const token = process.env.SMARTCRAWL_BROWSER_TOKEN;
  if (!token || token.length < 32) return;
  setInterval(() => {
    for (const s of sessions.values())
      if (Date.now() >= current(s)) void close(s).catch(() => console.warn("Profile save failed"));
    for (const [id, c] of closed) if (Date.now() - c.at > 3600000) closed.delete(id);
  }, 5000).unref();

  app.post("/internal/sessions", async (req, res) => {
    if (!authorizedSession(req.headers.authorization))
      return res.sendStatus(401);
    const { team, op, name, source, options, actions, timeout, status } = req.body;
    if (typeof team !== "string" || !team) return res.sendStatus(400);
    const id = op === "create" ? randomUUID() : req.body.id;
    const owned = [...sessions.values()].filter((s) => s.team === team);
    if (op === "list") {
      const active = owned
        .filter((s) => !s.closing && current(s) > Date.now())
        .map(describeSession);
      const old = [...closed.values()].filter((c) => c.team === team).map((c) => c.meta);
      return res.json({
        success: true,
        sessions: [...active, ...old].filter((s) => !status || status === s.status),
      });
    }
    if (op === "profiles") {
      const profiles = [];
      for (const item of await files(team)) {
        const record = await load(team, join(dir(team), item));
        if (record)
          profiles.push({
            name: record.name,
            savedAt: record.savedAt,
            createdAt: record.createdAt,
            sizeBytes: Buffer.byteLength(JSON.stringify(record.state)),
          });
      }
      return res.json({
        success: true,
        profiles: profiles.sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
      });
    }
    if (op === "deleteProfile") {
      if (
        [...locks.values()].some((l) => l.team === team && l.profile === name) ||
        owned.some((s) => s.options.profile?.name === name)
      )
        return res.sendStatus(409);
      if (!(await load(team, file(team, name)))) return res.sendStatus(404);
      await rm(file(team, name));
      return res.json({ success: true });
    }
    if (typeof id !== "string" || !id) return res.sendStatus(400);
    let s = sessions.get(id);
    const policy=JSON.stringify(req.body.targetRules??null);
    if (s && (s.team !== team || s.closing || current(s) <= Date.now())) return res.sendStatus(404);
    if (s?.busy || locks.has(id)) return res.sendStatus(409);
    if (op === "stop") {
      if (!s) return res.sendStatus(404);
      await close(s);
      return res.json({
        success: true,
        sessionDurationMs: Date.now() - s.started,
        creditsBilled: 0,
      });
    }
    if(s&&s.policy!==policy){
      await close(s,false);
      return res.sendStatus(409);
    }
    if (!s && (op === "create" || (op === "execute" && source))) {
      const pending = [...locks.values()].filter((l) => l.team === team);
      if (sessions.size + locks.size >= max || owned.length + pending.length >= 3)
        return res.sendStatus(429);
      if (
        options?.profile &&
        (pending.some((l) => l.profile === options.profile.name) ||
          owned.some((row) => row.options.profile?.name === options.profile.name))
      )
        return res.sendStatus(409);
      locks.set(id, { team, profile: options?.profile?.name });
      let context: BrowserContext | undefined;
      try {
        const profile = options?.profile
          ? await load(team, file(team, options.profile.name))
          : undefined;
        context = (await create(profile?.state,req.body.targetRules)).context;
        const page = await context.newPage();
        context.on("page", (p) => {
          if (p !== page) void p.close().catch(() => {});
        });
        page.setDefaultTimeout(15000);
        if (source) {
          await safe(source);
          await page.goto(source, { waitUntil: "domcontentloaded" });
        }
        s = {
          policy,
          id,
          team,
          context,
          page,
          options: options ?? { ttl: 300 },
          started: Date.now(),
          last: Date.now(),
          busy: false,
          closing: false,
        };
        sessions.set(id, s);
        if (op === "create") return res.json({ success: true, ...describeSession(s) });
      } catch {
        await context?.close().catch(() => {});
        return res.sendStatus(422);
      } finally {
        locks.delete(id);
      }
    }
    if (!s) return res.sendStatus(404);
    if (op !== "execute" || !Array.isArray(actions) || actions.length > 12)
      return res.sendStatus(400);
    s.busy = true;
    s.last = Date.now();
    const ms = Math.min(current(s) - s.last, Math.min(Number(timeout) || 30, 60) * 1000);
    const timer = setTimeout(() => {
      void close(s!, false).catch(() => {});
    }, ms);
    try {
      s.page.setDefaultTimeout(ms);
      const result = await run(s.page, actions, safe);
      s.last = Date.now();
      return res.json({
        success: true,
        sessionId: id,
        stdout: result,
        output: result,
        result,
        stderr: "",
        exitCode: 0,
        killed: false,
      });
    } catch {
      return res.sendStatus(422);
    } finally {
      clearTimeout(timer);
      s.busy = false;
    }
  });
}
