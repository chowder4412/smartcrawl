import { generateURLPermutations } from "./crawl-redis";

describe("generateURLPermutations", () => {
  it("generates permutations correctly", () => {
    const bareHttps = generateURLPermutations("https://github.com/chowder4412/smartcrawl").map(
      x => x.href,
    );
    expect(bareHttps.length).toBe(12);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(
      true,
    );
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(
      true,
    );
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(
      true,
    );
    expect(bareHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);

    const bareHttp = generateURLPermutations("https://github.com/chowder4412/smartcrawl").map(
      x => x.href,
    );
    expect(bareHttp.length).toBe(12);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(
      true,
    );
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(bareHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);

    const wwwHttps = generateURLPermutations("https://github.com/chowder4412/smartcrawl").map(
      x => x.href,
    );
    expect(wwwHttps.length).toBe(12);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(
      true,
    );
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttps.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);

    const wwwHttp = generateURLPermutations("https://github.com/chowder4412/smartcrawl").map(
      x => x.href,
    );
    expect(wwwHttp.length).toBe(12);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl/")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
    expect(wwwHttp.includes("https://github.com/chowder4412/smartcrawl")).toBe(true);
  });
});
