// Bundles frontend/src into the single file the integration serves.
// `--check` builds in memory and fails when the committed bundle differs, so a
// HACS install (which ships the repository as committed) always matches source.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const entry = fileURLToPath(new URL("src/index.ts", import.meta.url));
const outfile = fileURLToPath(
  new URL("../custom_components/node_red_home_automation/frontend/nrha-channel-card.js", import.meta.url),
);

const result = await build({
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  legalComments: "none",
  charset: "utf8",
  write: false,
  outfile,
  banner: { js: "// Generated from frontend/src by `npm run build`. Do not edit." },
});

const output = result.outputFiles[0];
if (!output) throw new Error("esbuild produced no output");

if (process.argv.includes("--check")) {
  const committed = await readFile(outfile, "utf8").catch(() => null);
  if (committed !== output.text) {
    console.error(`${outfile} is out of date with frontend/src; run npm run build and commit it`);
    process.exit(1);
  }
  console.log("bundle matches source");
} else {
  await writeFile(outfile, output.text);
  console.log(`wrote ${outfile} (${output.text.length} bytes)`);
}
