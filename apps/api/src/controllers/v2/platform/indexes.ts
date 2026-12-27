import { open } from "node:fs/promises";
import { z } from "zod";
import { config } from "../../../config";
import { absent, endpoint, Failure, unsupported } from "./http";

const word = z.string().trim().min(1).max(256);
const query = z.string().trim().min(1).max(1000);
const address = z.url({ protocol: /^https?$/ });
const labels = z.array(word).max(100).default([]);
const doc = z.object({ id: word, url: address, title: query, text: z.string().max(200000) });
const kind = z.enum(["doc", "issue", "pull_request", "readme"]);
const developer = doc.extend({
  type: kind,
  repo: word.optional(),
  source: word.optional(),
  language: word.optional(),
  topics: labels,
  license: word.optional(),
  stars: z.int().nonnegative().default(0),
  archived: z.boolean().default(false),
  fork: z.boolean().default(false),
  skill: z.boolean().default(false),
});
const court = z.enum([
  "federal-supreme",
  "federal-appellate",
  "federal-district",
  "federal-bankruptcy",
  "federal-special",
  "military",
  "state-supreme",
  "state-appellate",
  "state",
]);
const gov = doc.extend({
  jurisdiction: word.optional(),
  court: word.optional(),
  courtType: court.optional(),
  cites: labels,
  citedAs: labels,
  source: z.enum(["web", "gov"]).default("gov"),
});
const paper = z.object({
  paperId: word,
  primaryId: word.optional(),
  ids: z.record(word, word).optional(),
  title: query,
  abstract: z.string().max(30000),
  text: z.string().max(200000).default(""),
  authors: labels,
  categories: labels,
  createdDate: z.iso.date().optional(),
  updateDate: z.iso.date().optional(),
  references: z.array(word).max(1000).default([]),
});
const protein = z.object({
  accession: word,
  entryName: word,
  name: query,
  gene: word.optional(),
  synonyms: labels,
  organism: word,
  url: address,
});
const catalog = z.strictObject({
  developer: z.array(developer).max(10000).optional(),
  government: z.array(gov).max(10000).optional(),
  papers: z.array(paper).max(10000).optional(),
  proteins: z.object({ release: word, records: z.array(protein).max(10000) }).optional(),
});
async function loadCatalog() {
  const fd = await open(config.SMARTCRAWL_INDEX_FILE!, "r");
  try {
    const st = await fd.stat();
    if (!st.isFile() || st.size > 16 * 1024 * 1024) throw new Error("Invalid catalog");
    return catalog.parse(JSON.parse(await fd.readFile("utf8")));
  } finally {
    await fd.close();
  }
}
let loading: ReturnType<typeof loadCatalog> | undefined;
async function collection<K extends keyof z.infer<typeof catalog>>(k: K) {
  if (config.SMARTCRAWL_INDEX_FILE) {
    const data = await (loading ??= loadCatalog()).catch(() => {
      loading = undefined;
      throw new Failure(503, "Invalid local search catalog", "INDEX_INVALID");
    });
    if (data[k]) return data[k]!;
  }
  throw new Failure(503, "Configure the " + k + " catalog on this server", "INDEX_NOT_CONFIGURED");
}

const lower = (v: string) => v.toLowerCase();
const same = (a?: string, b?: string) => !!a && !!b && lower(a) === lower(b);
const choose = (values: string[] | undefined, v?: string) =>
  !values || values.some((x) => same(x, v));
const many = (spec: z.ZodType<string> = word) =>
  z
    .preprocess(
      (x) => (typeof x === "string" ? x.split(",").map((v) => v.trim()) : x),
      z.array(spec).min(1).max(50),
    )
    .optional();
const k = z.coerce.number().int().min(1).max(500);
const flag = z
  .union([z.boolean(), z.enum(["true", "false"]).transform((s) => s === "true")])
  .optional();
function scorer(q: string) {
  const terms = [...new Set(lower(q).match(/[\p{L}\p{N}_]+/gu))].slice(0, 32);
  return (text: string, title = "") => {
    const t = lower(title),
      s = lower(text);
    return terms.reduce((n, x) => n + (t.includes(x) ? 3 : 0) + (s.includes(x) ? 1 : 0), 0);
  };
}
function excerpts(text: string, score: ReturnType<typeof scorer>, count: number) {
  return (text.match(/[\s\S]{1,750}/g) ?? [])
    .map((text) => ({ text, score: score(text) }))
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, count);
}
const ranked = <T extends { score: number }>(rows: T[]) =>
  rows.filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
const devRequest = z.strictObject({
  query,
  k: k.default(10),
  types: many(kind),
  repos: many(),
  sources: many(),
  skills: z.literal("only").optional(),
  passages: k.max(10).default(2),
  language: word.optional(),
  topic: word.optional(),
  license: word.optional(),
  min_stars: z.coerce.number().int().nonnegative().optional(),
  max_stars: z.coerce.number().int().nonnegative().optional(),
  archived: flag,
  fork: flag,
});
export const searchDeveloper = endpoint(async (req) => {
  const q = devRequest.parse(req.method === "GET" ? req.query : req.body);
  const all = await collection("developer"),
    score = scorer(q.query);
  const matches = all.filter(
    (d) =>
      choose(q.types, d.type) &&
      choose(q.repos, d.repo) &&
      choose(q.sources, d.source) &&
      (!q.skills || d.skill) &&
      (!q.topic || d.topics.some((t) => same(t, q.topic))) &&
      (!q.language || same(q.language, d.language)) &&
      (!q.license || same(q.license, d.license)) &&
      d.stars >= (q.min_stars ?? 0) &&
      d.stars <= (q.max_stars ?? Infinity) &&
      (q.fork === undefined || q.fork === d.fork) &&
      (q.archived === undefined || q.archived === d.archived),
  );
  const results = ranked(matches.map((d) => ({ d, score: score(d.text, d.title) })))
    .slice(0, q.k)
    .map(({ d }) => {
      const snippets = excerpts(d.text, score, q.passages);
      return {
        id: d.id,
        url: d.url,
        title: d.title,
        license: d.license,
        passages: (snippets.length ? snippets : [{ text: d.text.slice(0, 750) }]).map(
          ({ text }) => ({ text, citation_url: d.url, truncated: d.text.length > text.length }),
        ),
      };
    });
  const repos = q.repos?.map((repo) => {
    const rows = all.filter((d) => same(d.repo, repo)),
      has = (t: string) => rows.some((r) => r.type === t);
    return {
      repo,
      canonicalRepo: rows[0]?.repo ?? repo,
      indexed: !!rows.length,
      types: { issue: has("issue"), pullRequest: has("pull_request"), readme: has("readme") },
    };
  });
  const sources = q.sources?.map((source) => ({
    source,
    indexed: all.some((d) => same(d.source, source)),
  }));
  return {
    success: true,
    partial: Boolean(repos?.some((x) => !x.indexed) || sources?.some((x) => !x.indexed)),
    results,
    repos,
    sources,
  };
});
export const searchGov = endpoint(async (req) => {
  const q = z
    .strictObject({
      query,
      k: k.default(10),
      jurisdiction: word.optional(),
      court: word.optional(),
      courtType: court.optional(),
      cites: many(),
      domain: word.optional(),
      sources: many(z.enum(["gov", "web"])),
    })
    .parse(req.method === "GET" ? req.query : req.body);
  const all = await collection("government"),
    score = scorer(q.query);
  const results = ranked(
    all
      .filter(
        (d) =>
          choose(q.sources, d.source) &&
          (!q.domain || same(q.domain, new URL(d.url).hostname)) &&
          (!q.jurisdiction || same(q.jurisdiction, d.jurisdiction)) &&
          (!q.court || same(q.court, d.court)) &&
          (!q.courtType || d.courtType === q.courtType) &&
          (!q.cites || d.cites.some((c) => choose(q.cites, c))),
      )
      .map((d) => ({ d, score: score(d.text, d.title) })),
  );
  const group = (s: string) =>
    results
      .filter((x) => x.d.source === s)
      .slice(0, q.k)
      .map(({ d: { text, source, id, ...item } }, i) => ({
        ...item,
        description: text.slice(0, 500),
        position: i + 1,
      }));
  return {
    success: true,
    data: { web: group("web"), gov: group("gov") },
    warning: "Results are limited to the configured local catalog.",
  };
});

type Paper = z.infer<typeof paper>;
function details({ text, references, ...p }: Paper) {
  return { ...p, primaryId: p.primaryId ?? p.paperId };
}
function find(all: Paper[], id: unknown) {
  const name = word.parse(id);
  return (
    all.find((p) => [p.paperId, p.primaryId, ...Object.values(p.ids ?? {})].includes(name)) ??
    absent()
  );
}
export const searchPapers = endpoint(async (req) => {
  const q = z
    .strictObject({
      query,
      k: k.default(40),
      authors: many(),
      categories: many(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      sort: z.enum(["date_desc", "relevance"]).default("relevance"),
    })
    .parse(req.query);
  const score = scorer(q.query);
  const results = ranked(
    (await collection("papers"))
      .filter(
        (p) =>
          (!q.authors || p.authors.some((v) => choose(q.authors, v))) &&
          (!q.categories || p.categories.some((v) => choose(q.categories, v))) &&
          (!q.from || (p.createdDate && p.createdDate >= q.from)) &&
          (!q.to || (p.createdDate && p.createdDate <= q.to)),
      )
      .map((p) => ({ ...details(p), score: score(p.abstract + " " + p.text, p.title) })),
  );
  if (q.sort === "date_desc")
    results.sort((a, b) => (b.createdDate ?? "").localeCompare(a.createdDate ?? ""));
  return { success: true, results: results.slice(0, q.k) };
});
export const getPaper = endpoint(async (req) => {
  const { query: q, k: n } = z
    .strictObject({ query: query.optional(), k: k.default(5) })
    .parse(req.query);
  const p = find(await collection("papers"), req.params.id);
  return {
    success: true,
    paper: details(p),
    ...(q ? { paperId: p.paperId, query: q, passages: excerpts(p.text, scorer(q), n) } : {}),
  };
});
export const similarPapers = endpoint(async (req) => {
  const q = z
    .strictObject({
      k: k.default(40),
      intent: query.optional(),
      mode: z.enum(["similar", "citers", "references"]).default("similar"),
      rerank: flag,
      anchor: word.optional(),
    })
    .parse(req.query);
  if (q.rerank || q.anchor) unsupported("Neural reranking or anchors");
  const all = await collection("papers"),
    seed = find(all, req.params.id);
  const score = scorer(q.intent ?? seed.title + " " + seed.abstract);
  const rows = ranked(
    all
      .filter(
        (p) =>
          p !== seed &&
          (q.mode === "similar" ||
            (q.mode === "references"
              ? seed.references.includes(p.paperId)
              : p.references.includes(seed.paperId))),
      )
      .map((p) => ({
        ...details(p),
        score: score(p.abstract, p.title) + (q.mode === "similar" ? 0 : 1),
      })),
  );
  return {
    success: true,
    results: rows.slice(0, q.k),
    poolSize: rows.length,
    truncated: rows.length > q.k,
    note: "Local keyword ranking and supplied citation links.",
  };
});
export const lookupProtein = endpoint(async (req) => {
  const q = z.strictObject({ protein: word, organism: word.optional() }).parse(req.query);
  const { records, release } = await collection("proteins");
  const candidates = records
    .filter((p) => !q.organism || same(p.organism, q.organism))
    .flatMap((p) => {
      const matchedBy =
        (["accession", "entryName", "gene", "name"] as const).find((x) => same(p[x], q.protein)) ??
        (p.synonyms.some((s) => same(s, q.protein)) ? "synonym" : null);
      return matchedBy ? [{ ...p, matchedBy }] : [];
    });
  const base = {
    success: true,
    release,
    notice: "Metadata only, from the configured local catalog.",
  };
  if (!candidates.length) return { ...base, match: "not_found" };
  if (candidates.length > 1)
    return {
      ...base,
      match: "ambiguous",
      candidateCount: candidates.length,
      candidates: candidates.slice(0, 50),
    };
  return { ...base, match: "found", protein: candidates[0] };
});
