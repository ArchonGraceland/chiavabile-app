/**
 * Withdraws every feed post tagged `chiavabile-progress-seed` that the seed
 * keys can sign for, including orphans from earlier runs that the manifest no
 * longer lists. Then records whatever could not be withdrawn.
 *
 *   node scripts/clear-seed-posts.mjs --dry
 *   node scripts/clear-seed-posts.mjs
 */

import { readFile, writeFile } from "node:fs/promises";
import * as NT from "../media-server/node_modules/nostr-tools/lib/esm/index.js";

const ROOT = new URL("..", import.meta.url).pathname;
const MANIFEST = `${ROOT}seed/manifest.json`;
const KEYS = `${ROOT}seed/keys.json`;
const RELAYS = ["wss://relay.primal.net", "wss://nos.lol", "wss://relay.snort.social"];
const DRY = process.argv.includes("--dry");

const now = () => Math.floor(Date.now() / 1000);
const fromHex = (hex) => Uint8Array.from(hex.match(/../g).map((pair) => parseInt(pair, 16)));
const toHex = (bytes) => Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");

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

const keys = JSON.parse(await readFile(KEYS, "utf8"));
const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
const byPubkey = new Map(Object.entries(keys).map(([slug, hex]) => [NT.getPublicKey(fromHex(hex)), { slug, hex }]));

const pool = new NT.SimplePool();
const events = await pool.querySync(RELAYS, { kinds: [20], "#t": ["chiavabile-progress-seed"], limit: 300 }, { maxWait: 8000 });
if (events.length) pool.close(RELAYS);

console.log(`${events.length} seed posts found.`);
const kept = [];
for (const event of events) {
  const owner = byPubkey.get(event.pubkey);
  if (!owner) {
    console.log(`no key for ${event.id.slice(0, 8)}, keeping`);
    kept.push({ id: event.id, slug: "", axis: "unknown" });
    continue;
  }
  const deletion = NT.finalizeEvent({
    kind: 5,
    created_at: now(),
    tags: [["e", event.id], ["k", "20"]],
    content: "seed post withdrawn",
  }, fromHex(owner.hex));

  if (DRY) {
    console.log(`would delete ${event.id.slice(0, 8)} (${owner.slug})`);
    kept.push({ id: event.id, slug: owner.slug, axis: "dry" });
    continue;
  }

  const acks = await publish(deletion);
  console.log(`${owner.slug} ${event.id.slice(0, 8)} ${acks}/${RELAYS.length} relays`);
  if (!acks) kept.push({ id: event.id, slug: owner.slug, axis: "" });
  await new Promise((resolve) => setTimeout(resolve, 300));
}

if (DRY) {
  console.log(`\n${events.length} posts would be withdrawn.`);
} else {
  manifest.posts = kept;
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`\n${events.length - kept.length} withdrawn, ${kept.length} kept.`);
}
