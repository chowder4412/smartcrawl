import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { guardedFetch, withTargets } from "../outbound";
import { settings, parseRatings } from "../target-policy";
it("rejects expired reputation data, including wildcard score keys", () => {
  expect(() =>
    parseRatings(
      '{"expiresAt":"2000-01-01T00:00:00Z","scores":{"test.example":70}}',
    ),
  ).toThrow();
  expect(() => parseRatings('{"*.example":40}')).toThrow();
  expect(parseRatings('{"TEST.EXAMPLE":11}').scores["test.example"]).toBe(11);
});
it("checks redirect destinations and isolates simultaneous policies", async () => {
  let denied = 0;
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(302, { Location: "http://localhost:" + port + "/final" });
    } else if (req.url === "/loop") {
      res.writeHead(302, { Location: "/loop" });
    } else denied++;
    res.end("ok");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const url = "http://127.0.0.1:" + port;
  try {
    const rules = settings.parse({
      mode: "normal",
      blacklist: ["localhost"],
      failurePolicy: "open",
    });
    const [a, b] = await Promise.allSettled([
      withTargets(rules, () => guardedFetch(url)),
      guardedFetch(url),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("fulfilled");
    if (b.status === "fulfilled") await b.value.text();
    expect(denied).toBe(1);
    await expect(guardedFetch(url + "/loop")).rejects.toThrow(
      /redirect limit/i,
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
