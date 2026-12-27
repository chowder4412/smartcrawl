/*
 * The entry point of every process: `node dist/src/main.js <role> [arguments]`.
 *
 * The role name is taken out of `process.argv`, so a role sees the same
 * arguments whichever file its process was started from.
 *
 * This file and what it imports load nothing with a side effect, so the first
 * code a process runs is still its role's own module.
 */
import { coreParts, createService, defaultModules, run } from "./service";
import { localUsageBilling } from "./services/local-usage";
import { deploymentAccess } from "./services/access-control";

/** Builds the service and starts one of its process roles in this process. */
export async function startRole(role: string): Promise<void> {
  const { config } = await import("./config.js");
  const access = deploymentAccess(config);
  const modules = defaultModules();
  modules.billing = localUsageBilling();
  if (access) {
    modules.auth = access.auth;
    modules.limits = access.limits;
    modules.billing.authorize = access.authorize;
  }
  return run(createService({ modules }, coreParts()), role, __filename);
}

if (require.main === module) {
  const [role = ""] = process.argv.splice(2, 1);
  // oxlint-disable-next-line unicorn/prefer-top-level-await -- The role entry point compiles to CommonJS.
  void startRole(role);
}
