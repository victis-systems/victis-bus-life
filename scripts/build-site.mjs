// Gathers the web (computer) version of Bus Life into dist/ for hosting.
// It copies exactly the files the service worker (sw.js) keeps for offline
// use, plus sw.js itself, so nothing else in this repo (tests, Android
// project, store files) is put online. Run by `npx wrangler deploy`.
import { readFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(repo, "dist");
const sw = readFileSync(join(repo, "sw.js"), "utf8");
const m = sw.match(/const\s+SHELL\s*=\s*\[([^\]]*)\]/);
if (!m) throw new Error("Couldn't find the SHELL list in sw.js");
const files = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]).filter((f) => f !== "./" && f !== "/");
files.push("sw.js");

const html = readFileSync(join(repo, "index.html"), "utf8");
if (/<(script|link)[^>]+(src|href)=["']https?:/i.test(html)) {
  throw new Error("index.html loads something from the internet; the app must work offline");
}

rmSync(out, { recursive: true, force: true });
for (const f of files) {
  const src = join(repo, f);
  if (!existsSync(src)) throw new Error(`sw.js lists ${f}, but it isn't in the repo`);
  mkdirSync(dirname(join(out, f)), { recursive: true });
  copyFileSync(src, join(out, f));
}
console.log(`dist/ ready: ${files.length} files`);
