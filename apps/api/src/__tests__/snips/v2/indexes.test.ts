import request from "supertest";
import { describeIf, TEST_API_URL, TEST_SELF_HOST } from "../lib";

const keyed = TEST_SELF_HOST && process.env.TEST_KEYED_SERVER === "true";
const api = request(TEST_API_URL);
const owner = "Bearer " + process.env.TEST_API_KEY;

const post = (path: string, body: object) =>
  api
    .post("/v2" + path)
    .set("Authorization", owner)
    .send(body);
const get = (path: string, token = owner) =>
  api.get("/v2" + path).set("Authorization", token);

describeIf(keyed && Boolean(process.env.SMARTCRAWL_INDEX_FILE))(
  "Local catalog",
  () => {
    it("ranks developer passages for GET and POST, applies filters and rejects invalid limits", async () => {
      const path = "/search/developer";
      const a = await get(path + "?query=workers&language=typescript").expect(
        200,
      );
      expect(a.body.results[0].passages[0].text).toContain("retry");
      expect(
        (
          await post(path, { query: "workers", repos: ["demo/queue"] }).expect(
            200,
          )
        ).body.results,
      ).toEqual(a.body.results);
      expect(
        (await post(path, { query: "workers", min_stars: 10 })).body.results,
      ).toEqual([]);
      await get(path + "?query=workers&k=-1").expect(400);
    });
    it("filters government records by jurisdiction", async () => {
      const path = "/search/gov";
      expect(
        (await get(path + "?query=room&jurisdiction=demo").expect(200)).body
          .data.gov[0].title,
      ).toBe("Council minutes");
      expect(
        (await post(path, { query: "room", jurisdiction: "other" }).expect(200))
          .body.data.gov,
      ).toEqual([]);
    });
    it("searches papers, reads passages and looks up related papers and references", async () => {
      const path = "/search/research/papers";
      expect(
        (
          await get(path + "?query=queue&authors=Author%20One").expect(200)
        ).body.results.map((p: { paperId: string }) => p.paperId),
      ).toEqual(["item-A"]);
      expect(
        (await get(path + "/item-A?query=retries").expect(200)).body.passages,
      ).toHaveLength(1);
      for (const mode of ["similar", "references"])
        expect(
          (await get(path + "/item-A/similar?mode=" + mode).expect(200)).body
            .results[0].paperId,
        ).toBe("item-B");
      await get(path + "/missing").expect(404);
    });
    it("looks up locally supplied metadata by accession or synonym", async () => {
      const path = "/search/research/proteins?protein=";
      expect(
        (await get(path + "demo").expect(200)).body.protein.accession,
      ).toBe("TEST001");
      expect((await get(path + "unknown").expect(200)).body.match).toBe(
        "not_found",
      );
    });
  },
);

describeIf(
  TEST_SELF_HOST &&
    process.env.SMARTCRAWL_ALLOW_UNAUTHENTICATED === "true" &&
    !process.env.SMARTCRAWL_INDEX_FILE,
)("Unconfigured catalog", () => {
  it("reports missing data separately from an empty result", async () => {
    const r = await get("/search/developer?query=workers").expect(503);
    expect(r.body.code).toBe("INDEX_NOT_CONFIGURED");
  });
});
