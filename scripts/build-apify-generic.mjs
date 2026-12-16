import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const slug = process.argv[2] ?? "nordic-kyb-mcp";
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const entry = resolve(root, `servers/${slug}/src/entry-apify.ts`);
const outfile = resolve(root, `servers/${slug}/apify-bundle/apify.mjs`);

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  minify: false,
  sourcemap: true,
  logLevel: "info"
});
