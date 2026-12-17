#!/usr/bin/env node
// Which API prefixes each portal calls: follows imports from src/app/<portal>/** (pages, layouts) through
// src/** and collects "/api/..." strings. Used to set the API role rules (one role, one portal).
// Usage: node tools/portal-api-map.mjs [--json]
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
export const PORTAL_DIRS = ["super-admin", "admin", "transport-admin", "transport-manager", "engineer", "developer", "teacher", "driver", "conductor", "portal"];

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(tsx?|jsx?)$/.test(n)) out.push(p);
  }
  return out;
}
function resolveImport(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const c of [base, base + ".ts", base + ".tsx", join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}
const IMPORT = /(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const API = /["'`](\/api\/[A-Za-z0-9_\-/]+)/g;

export function apiPrefixes(url) {
  const parts = url.split("/").filter(Boolean); // api, a, b, c
  return "/" + parts.slice(0, Math.min(parts.length, 3)).join("/");
}

export function portalApiMap() {
  const map = {};
  for (const portal of PORTAL_DIRS) {
    const dir = join(SRC, "app", portal);
    if (!existsSync(dir)) continue;
    const seen = new Set();
    const stack = walk(dir);
    const apis = new Set();
    while (stack.length) {
      const f = stack.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      // Server-only libs and API routes are not "called" by the portal.
      if (f.includes(`${join("src", "app", "api")}`)) continue;
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(API)) apis.add(apiPrefixes(m[1]));
      for (const m of text.matchAll(IMPORT)) {
        const r = resolveImport(f, m[1] || m[2]);
        if (r && r.startsWith(SRC)) stack.push(r);
      }
    }
    map[portal] = [...apis].sort();
  }
  return map;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const map = portalApiMap();
  if (process.argv.includes("--json")) console.log(JSON.stringify(map, null, 2));
  else {
    const byApi = {};
    for (const [p, list] of Object.entries(map)) for (const a of list) (byApi[a] ||= []).push(p);
    for (const a of Object.keys(byApi).sort()) console.log(a.padEnd(48), byApi[a].join(", "));
  }
}
