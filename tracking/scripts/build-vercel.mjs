// Bundles src/serverless.ts into Vercel's build output format, so the deploy does not depend on
// how the platform compiles TypeScript.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const out = ".vercel/output";
const fn = `${out}/functions/index.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: ["src/serverless.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  external: ["pg-native"],
  outfile: `${fn}/index.js`,
  // The launcher calls module.exports.
  footer: { js: "module.exports = module.exports.default;" },
});
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));
json(`${fn}/.vc-config.json`, {
  runtime: "nodejs22.x",
  handler: "index.js",
  launcherType: "Nodejs",
  shouldAddHelpers: false,
  maxDuration: 15,
});
json(`${out}/config.json`, { version: 3, routes: [{ src: "/(.*)", dest: "/index" }] });
