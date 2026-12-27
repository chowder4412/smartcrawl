import { Queue, Worker } from "bullmq";
import { z } from "zod";
import { db } from "./http";
import { logger } from "../../../lib/logger";

const background = z.object({
  team: z.string().min(1),
  id: z.uuid(),
  check: z.uuid().optional(),
});
type Task = z.infer<typeof background>;
const name = "smartcrawl-platform";
let queue: Queue<Task> | undefined;
let worker: Worker<Task> | undefined;
export function jobs() {
  return (queue ??= new Queue<Task>(name, {
    connection: db(),
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 },
  }));
}

export function startJobs() {
  worker ??= new Worker<Task>(
    name,
    async (job) => {
      const task = background.parse(job.data);
      if (job.name === "monitor") {
        const { runCheck } = await import("./monitors.js");
        await runCheck(task.team, task.id, task.check);
      } else if (job.name === "agent") {
        const { runAgent } = await import("./agents.js");
        await runAgent(task.team, task.id);
      }
    },
    { connection: db(), concurrency: 3 },
  );
  worker.on("error", () => logger.warn("Platform queue unavailable"));
  worker.on("failed", (job) => logger.warn("Background work failed", { kind: job?.name }));
}
export async function stopJobs() {
  await worker?.close();
  await queue?.close();
}
