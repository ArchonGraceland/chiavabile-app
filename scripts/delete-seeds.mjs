/**
 * Delete published seed profiles with NIP-09 deletion events.
 *
 *   node scripts/delete-seeds.mjs            # list what is published
 *   node scripts/delete-seeds.mjs 23 24 25   # delete by slug
 *   node scripts/delete-seeds.mjs --all      # delete every seed
 *
 * Deletion is best-effort: relays that honour kind 5 drop the profile, the
 * rest keep serving it until its 30-day expiration. The manifest records when
 * each profile was deleted. No photos are removed from Blossom.
 */

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as NT from "../media-server/node_modules/nostr-tools/lib/esm/index.js";

const RELAYS = ["wss://relay.primal.net", "wss://nos.lol", "wss://nostr.mom"];
const ROOT = new URL("..", import.meta.url).pathname;
const KEYS = join(ROOT, "seed/keys.json");
const MANIFEST = join(ROOT, "seed/manifest.json");
const now = () => Math.floor(Date.now() / 1000);
const fromHex = (hex) => Uint8Array.from(hex.match(/../g).map((pair) => parseInt(pair, 16)));

async function publish(event) {
  const results = await Promise.all(RELAYS.map((url) => new Promise((resolve) => {
    const ws = new WebSocket(url);
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 8000);
    ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
    ws.onmessage = (msg) => {
      let data;
      try { data = JSON.parse(msg.data); } catch { return; }
      if (data[0] === "OK" && data[1] === event.id) {
        clearTimeout(timer);
        done(Boolean(data[2]));
      }
    };
    ws.onerror = () => done(false);
  })));
  return results.filter(Boolean).length;
}

const arg = process.argv[2];
const keys = JSON.parse(await readFile(KEYS, "utf8").catch(() => "{}"));
let manifest = { tag: "chiavabile-seed", profiles: [] };
try { manifest = JSON.parse(await readFile(MANIFEST, "utf8")); } catch {}

const known = new Map(manifest.profiles.map((entry) => [entry.slug, entry]));
for (const slug of Object.keys(keys)) {
  if (!known.has(slug)) {
    const pubkey = NT.getPublicKey(fromHex(keys[slug]));
    known.set(slug, { slug, name: "(untracked)", pubkey, deletedAt: 0 });
  }
}

if (!arg) {
  for (const entry of known.values()) {
    console.log(`${entry.slug}  ${entry.pubkey}  ${entry.name}${entry.deletedAt ? "  deleted" : ""}`);
  }
  console.log("\nnode scripts/delete-seeds.mjs <slug...> | --all");
  process.exit(0);
}

const slugs = arg === "--all" ? [...known.keys()] : process.argv.slice(2);

for (const slug of slugs) {
  const entry = known.get(slug);
  if (!entry) {
    console.error(`${slug}: no key`);
    continue;
  }
  if (!keys[slug]) {
    console.error(`${slug}: no key`);
    continue;
  }
  const event = NT.finalizeEvent({
    kind: 5,
    created_at: now(),
    tags: [
      ["a", `30078:${entry.pubkey}:opendate-v1-profile`],
      ["k", "30078"],
      ["t", manifest.tag || "chiavabile-seed"],
    ],
    content: "Test profile removed",
  }, fromHex(keys[slug]));
  const acks = await publish(event);
  if (acks > 0) entry.deletedAt = now();
  console.log(`${slug} ${entry.name}: ${acks}/${RELAYS.length} relays`);
  await new Promise((r) => setTimeout(r, 400));
}

if (manifest.profiles.length) {
  for (const entry of manifest.profiles) {
    const live = known.get(entry.slug);
    if (live?.deletedAt) entry.deletedAt = live.deletedAt;
  }
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
}
