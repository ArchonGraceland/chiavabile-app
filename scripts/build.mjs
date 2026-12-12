import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const OUT = "dist";
const COPY = [
  "css",
  "js",
  "icons",
  "fonts",
  "img",
  "qrcode.min.js",
  "options.js",
  "nostr.bundle.js",
  "manifest.json",
  "sw.js",
  "icon.svg",
  "favicon.ico",
  "og.jpg",
  "robots.txt",
  "sitemap.xml",
];

function buildId() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha) return sha.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return Date.now().toString(36);
  }
}

async function stamp(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      await stamp(path);
      continue;
    }
    if (!/\.(html|js|json)$/.test(entry.name)) continue;
    const text = await readFile(path, "utf8");
    if (!text.includes("__BUILD__")) continue;
    await writeFile(path, text.replaceAll("__BUILD__", BUILD_ID));
  }
}

const BUILD_ID = buildId();

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const entry of COPY) {
  try {
    await cp(entry, join(OUT, entry), { recursive: true });
  } catch {
    // Optional entries such as og.jpg and robots.txt may not exist yet.
  }
}

for (const entry of await readdir(".", { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".html")) {
    await cp(entry.name, join(OUT, entry.name));
  }
}

await stamp(OUT);
console.log(`built ${OUT} at ${BUILD_ID}`);
