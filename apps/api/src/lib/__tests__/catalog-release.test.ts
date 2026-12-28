import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activate, stage } from "../catalog-release";
const fixture = JSON.parse(
  readFileSync(
    join(__dirname, "../../__tests__/snips/v2/fixtures/catalog.json"),
    "utf8",
  ),
);
const meta = {
  id: "r1",
  source: "https://example.org/release",
  counts: { developer: 2, government: 1, papers: 2, proteins: 1 },
};
it("publishes validated releases, retains the previous catalog and rolls back without accepting corrupt files", () => {
  const dir = mkdtempSync(join(tmpdir(), "sc-release-"));
  try {
    const live = join(dir, "active.json");
    const report = stage(dir, meta, fixture);
    expect(report.counts).toEqual(meta.counts);
    expect(report.rejectedRows).toBe(0);
    activate(dir, "r1");
    const old = readFileSync(live, "utf8");
    stage(
      dir,
      { ...meta, id: "r2" },
      { ...fixture, government: [{ ...fixture.government[0], title: "New" }] },
    );
    activate(dir, "r2");
    expect(readFileSync(live, "utf8")).not.toBe(old);
    activate(dir, "r1");
    expect(readFileSync(live, "utf8")).toBe(old);
    writeFileSync(join(dir, "releases/r2/catalog.json"), "{}");
    expect(() => activate(dir, "r2")).toThrow();
    expect(readFileSync(live, "utf8")).toBe(old);
    expect(() => stage(dir, meta, fixture)).toThrow();
    expect(() => activate(dir, "../r1")).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rejects invalid metadata, bad counts, duplicate keys and incomplete paper references", () => {
  const dir = mkdtempSync(join(tmpdir(), "sc-check-"));
  try {
    expect(() =>
      stage(dir, { ...meta, counts: { developer: 3 } }, fixture),
    ).toThrow();
    expect(() =>
      stage(
        dir,
        { ...meta, source: "https://name:secret@example.org" },
        fixture,
      ),
    ).toThrow();
    expect(() =>
      stage(dir, meta, {
        ...fixture,
        papers: [fixture.papers[0], fixture.papers[0]],
      }),
    ).toThrow();
    expect(() =>
      stage(dir, meta, {
        ...fixture,
        papers: [
          { ...fixture.papers[0], references: ["missing"] },
          fixture.papers[1],
        ],
      }),
    ).toThrow();
    expect(() =>
      stage(dir, meta, {
        ...fixture,
        government: [{ ...fixture.government[0], url: "file:///tmp" }],
      }),
    ).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
