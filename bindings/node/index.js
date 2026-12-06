import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import load from "node-gyp-build";

export const typescript = load(
  fileURLToPath(new URL("../..", import.meta.url)),
);
typescript.nodeTypeInfo = JSON.parse(
  readFileSync(new URL("../../src/node-types.json", import.meta.url), "utf8"),
);
typescript.HIGHLIGHTS_QUERY = readFileSync(
  new URL("../../queries/highlights.scm", import.meta.url),
  "utf8",
);
