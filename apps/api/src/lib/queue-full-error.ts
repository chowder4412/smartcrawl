const QUEUE_FULL_ERROR_NAME = "QueueFullError";

export class QueueFullError extends Error {
  statusCode = 429;

  constructor(queueSize: number, queueLimit: number) {
    super(
      `Queue limit reached: your team has ${queueSize} jobs queued (limit: ${queueLimit}). Please wait for existing jobs to complete before adding more. See https://github.com/chowder4412/smartcrawl/blob/main/SELF_HOST.md`,
    );
    this.name = QUEUE_FULL_ERROR_NAME;
  }
}
