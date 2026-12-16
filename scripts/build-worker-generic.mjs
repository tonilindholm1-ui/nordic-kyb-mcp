import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const slug = process.argv[2] ?? "nordic-kyb-mcp";
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const entry = resolve(root, `servers/${slug}/src/entry-worker.ts`);
const outfile = resolve(root, `servers/${slug}/dist/worker.js`);

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  mainFields: ["browser", "module", "main"],
  conditions: ["worker", "browser", "import", "default"],
  minify: false,
  sourcemap: true,
  logLevel: "info"
});
