import { resolve } from "node:path";
import { stage, activate, readCatalogInput } from "../src/lib/catalog-release";
const root = resolve(__dirname, "../../../_local/deployment/catalog");
const [command, value, input] = process.argv.slice(2);
try {
  if (command === "stage" && value && input)
    console.log(
      stage(
        root,
        JSON.parse(readCatalogInput(value)),
        JSON.parse(readCatalogInput(input)),
      ),
    );
  else if (command === "activate" && value && !input)
    console.log(activate(root, value));
  else
    throw Error(
      "Expected stage <release.json> <catalog.json> or activate <release-id>",
    );
} catch (e) {
  console.error(
    "Catalog command failed",
    e instanceof Error ? e.name : "unknown",
  );
  if (e instanceof Error && e.name === "Error")
    console.error(e.message.slice(0, 200));
  process.exitCode = 1;
}
