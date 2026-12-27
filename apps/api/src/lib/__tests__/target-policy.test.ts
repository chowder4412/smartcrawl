import { filterTargets } from "../target-policy";
const rows = [
  "https://good.example.net",
  "https://data.example.net",
  "https://example.net",
  "https://elsewhere.zip",
  "https://example.net.evil.org",
];
const rules = {
  mode: "normal",
  whitelist: ["good.example.net"],
  blacklist: ["*.example.net"],
  blockedTlds: ["zip"],
  failurePolicy: "closed",
  riskScoreThreshold: 75,
};
it("filters map and discovery candidates on label boundaries, with explicit whitelist precedence", async () => {
  expect(await filterTargets(rules, rows, "map")).toEqual([
    rows[0],
    rows[2],
    rows[4],
  ]);
  expect(
    await filterTargets(rules, rows, "crawl", { "example.net": 75 }),
  ).toEqual([rows[0], rows[4]]);
  expect(await filterTargets(rules, rows, "crawl", null)).toEqual([rows[0]]);
  expect(
    await filterTargets(
      { ...rules, failurePolicy: "open" },
      rows,
      "crawl",
      null,
    ),
  ).toEqual([rows[0], rows[2], rows[4]]);
  expect(await filterTargets(undefined, rows, "map")).toEqual(rows);
});
