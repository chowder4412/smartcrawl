// Provision a fresh local deployment. Never read credentials back into stdout.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../_local/", import.meta.url));
const directory = join(root, "deployment");
mkdirSync(root, { recursive: true, mode: 0o700 });
try {
  mkdirSync(directory, { mode: 0o700 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error("Refusing to overwrite _local/deployment. Reuse the existing files or review the directory before provisioning.");
  process.exit(1);
}

mkdirSync(join(directory, "catalog"), { mode: 0o755 });
const random = () => randomBytes(32).toString("hex");
const token = "sc-" + random();
const registry = [{
  teamId: randomUUID(),
  keyHashes: [createHash("sha256").update(token).digest("hex")],
  requestsPerMinute: 120,
  concurrency: 5,
  maxPages: 500,
}];

function save(name, contents, mode = 0o600) {
  writeFileSync(join(directory, name), contents + "\n", { mode, flag: "wx" });
}

// Only the digest registry is mounted read-only into the non-root API.
save("teams.json", JSON.stringify(registry, null, 2), 0o644);
save("api-key", token);
save("compose.env", [
  "POSTGRES_PASSWORD=" + random(),
  "REDIS_PASSWORD=" + random(),
  "RABBITMQ_PASSWORD=" + random(),
  "SMARTCRAWL_BROWSER_TOKEN=" + random(),
  "SMARTCRAWL_STORAGE_KEY=" + random(),
  "PARSE_UPLOAD_REF_SECRET=" + random(),
].join("\n"));
console.log("Created _local/deployment. Keep api-key and compose.env private. Back up all three files before starting the stack.");
