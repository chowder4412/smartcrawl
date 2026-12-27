import { z } from "zod";
export const word = z.string().trim().min(1).max(256);
export const query = z.string().trim().min(1).max(1000);
const address = z.url({ protocol: /^https?$/ });
const labels = z.array(word).max(100).default([]);
const doc = z.object({
  id: word,
  url: address,
  title: query,
  text: z.string().max(200000),
});
export const kind = z.enum(["doc", "issue", "pull_request", "readme"]);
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
export const court = z.enum([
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
export const paper = z.object({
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
export const catalog = z.strictObject({
  developer: z.array(developer).max(10000).optional(),
  government: z.array(gov).max(10000).optional(),
  papers: z.array(paper).max(10000).optional(),
  proteins: z
    .object({ release: word, records: z.array(protein).max(10000) })
    .optional(),
});
