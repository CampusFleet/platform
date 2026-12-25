#!/usr/bin/env node
/**
 * Copies the MapLibre GL web worker to public/vendor/maplibre-gl-worker-<version>.js so the browser loads it
 * from our own origin (CSP `worker-src 'self' blob:`). src/lib/maps/maplibre.ts points setWorkerUrl() here.
 * Runs on postinstall, predev and prebuild. The folder is git-ignored.
 * Usage: node tools/copy-maplibre-worker.mjs
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const pkgDir = path.join(root, "node_modules", "maplibre-gl");
const src = path.join(pkgDir, "dist", "maplibre-gl-worker.mjs");
if (!fs.existsSync(src)) {
  console.warn("[copy-maplibre-worker] maplibre-gl is not installed; skipped.");
  process.exit(0);
}
const { version } = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
const outDir = path.join(root, "public", "vendor");
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) {
  if (/^maplibre-gl-worker-.*\.js$/.test(f) && f !== `maplibre-gl-worker-${version}.js`) fs.rmSync(path.join(outDir, f));
}
const dest = path.join(outDir, `maplibre-gl-worker-${version}.js`);
fs.copyFileSync(src, dest);
console.log(`[copy-maplibre-worker] ${path.relative(root, dest)}`);
