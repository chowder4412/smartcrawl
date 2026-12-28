import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  statSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { catalog } from "./search-catalog";
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
const count = z.int().min(1).max(10000).optional();
const metadata = z.strictObject({
  id,
  source: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .refine(s => {
      const u = new URL(s);
      return !u.username && !u.password && !u.search && !u.hash;
    }),
  counts: z.strictObject({
    developer: count,
    government: count,
    papers: count,
    proteins: count,
  }),
});
const manifest = metadata.extend({
  importedAt: z.iso.datetime(),
  sha256: z.string().regex(/^[\da-f]{64}$/),
  rejectedRows: z.literal(0),
});
const maxBytes = 16 * 1024 * 1024;
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function readCatalogInput(file: string) {
  const st = statSync(file);
  if (!st.isFile() || st.size > maxBytes)
    throw new Error("Expected a JSON file up to 16 MiB");
  return readFileSync(file, "utf8");
}
function validate(raw: unknown, expected: z.infer<typeof metadata>["counts"]) {
  const data = catalog.parse(raw);
  const collections = {
    developer: data.developer?.map(d => d.id),
    government: data.government?.map(d => d.id),
    papers: data.papers?.map(d => d.paperId),
    proteins: data.proteins?.records.map(d => d.accession),
  };
  if (!Object.keys(expected).length)
    throw new Error("No collection counts supplied");
  for (const name of Object.keys(collections) as Array<
    keyof typeof collections
  >) {
    const keys = collections[name];
    if (
      keys?.length !== expected[name] ||
      (keys && new Set(keys).size !== keys.length)
    )
      throw new Error("Invalid IDs or count for " + name);
  }
  const papers = new Set(collections.papers);
  const aliases = new Map<string, string>();
  for (const row of data.papers ?? []) {
    if (row.createdDate && row.updateDate && row.createdDate > row.updateDate)
      throw new Error("Paper dates out of order");
    if (row.references.some(ref => !papers.has(ref) || ref === row.paperId))
      throw new Error("Invalid paper reference");
    for (const value of [
      row.paperId,
      row.primaryId,
      ...Object.values(row.ids ?? {}),
    ]) {
      if (!value) continue;
      if (aliases.has(value) && aliases.get(value) !== row.paperId)
        throw new Error("Ambiguous paper ID");
      aliases.set(value, row.paperId);
    }
  }
  for (const row of [
    ...(data.developer ?? []),
    ...(data.government ?? []),
    ...(data.proteins?.records ?? []),
  ]) {
    const parsed = new URL(row.url);
    if (parsed.username || parsed.password)
      throw new Error("Credentials in catalog URLs are prohibited");
  }
  return data;
}
export function stage(root: string, info: unknown, raw: unknown) {
  const meta = metadata.parse(info);
  const text = JSON.stringify(validate(raw, meta.counts));
  if (Buffer.byteLength(text) > maxBytes) throw new Error("Catalog too large");
  const record = manifest.parse({
    ...meta,
    importedAt: new Date().toISOString(),
    sha256: digest(text),
    rejectedRows: 0,
  });
  const dir = join(root, "releases", meta.id);
  mkdirSync(join(root, "releases"), { recursive: true });
  mkdirSync(dir);
  try {
    writeFileSync(join(dir, "catalog.json"), text, {
      flag: "wx",
      mode: 0o644,
      flush: true,
    });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(record, null, 2), {
      flag: "wx",
      mode: 0o644,
      flush: true,
    });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return record;
}
export function activate(root: string, release: string) {
  const dir = join(root, "releases", id.parse(release));
  const info = manifest.parse(
    JSON.parse(readCatalogInput(join(dir, "manifest.json"))),
  );
  const text = readCatalogInput(join(dir, "catalog.json"));
  if (info.id !== release || info.sha256 !== digest(text))
    throw new Error("Catalog integrity check failed");
  validate(JSON.parse(text), info.counts);
  const tmp = join(root, randomUUID() + ".tmp");
  try {
    writeFileSync(tmp, text, { flag: "wx", mode: 0o644, flush: true });
    renameSync(tmp, join(root, "active.json"));
  } finally {
    rmSync(tmp, { force: true });
  }
  return info;
}
