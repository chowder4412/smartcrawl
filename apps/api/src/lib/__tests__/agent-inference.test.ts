import { MockLanguageModelV4 } from "ai/test";
import { infer, whileActive, judgeChange } from "../agent-inference";
const opts = {
  prompt: "What project?",
  schema: {
    type: "object" as const,
    properties: { project: { type: "string" as const } },
    required: ["project"],
  },
};
const pages = [
  {
    url: "https://example.org",
    markdown: "Project is Smartcrawl",
    truncated: false,
  },
];
const model = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text" as const, text }],
      finishReason: { unified: "stop" as const, raw: "stop" },
      usage: {
        inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 3, text: 3, reasoning: 0 },
      },
      warnings: [],
    }),
  });
it("validates structured output locally and rejects missing or oversized data", async () => {
  const signal = AbortSignal.timeout(5000);
  expect(
    await infer(model('{"project":"Smartcrawl"}'), opts, pages, signal),
  ).toEqual({ project: "Smartcrawl" });
  for (const data of [
    "{}",
    "malformed",
    '{"project":1}',
    JSON.stringify({ project: "q".repeat(35000) }),
  ])
    await expect(infer(model(data), opts, pages, signal)).rejects.toThrow();
  await expect(
    infer(model(" "), { prompt: "Question" }, pages, signal),
  ).rejects.toThrow();
});
it("aborts in-flight work when another worker records cancellation", async () => {
  let stopped = false;
  await expect(
    whileActive(
      AbortSignal.timeout(3000),
      async () => false,
      signal =>
        new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => {
            stopped = true;
            reject(new Error("stopped"));
          });
        }),
      20,
    ),
  ).rejects.toThrow("stopped");
  expect(stopped).toBe(true);
});

it("checks a monitor judgment against its contract before delivery", async () => {
  const run = (text: string) =>
    judgeChange(
      model(text),
      "Track product name",
      "https://example.org/",
      "Old",
      "Smartcrawl",
      AbortSignal.timeout(3000),
    );
  const valid = {
    meaningful: true,
    confidence: "high",
    reason: "The product was renamed",
  };
  expect(await run(JSON.stringify(valid))).toMatchObject({
    ...valid,
    meaningfulChanges: [
      {
        type: "changed",
        before: "Old",
        after: "Smartcrawl",
        reason: valid.reason,
      },
    ],
  });
  await expect(
    run(JSON.stringify({ ...valid, confidence: "uncertain" })),
  ).rejects.toThrow();
});
