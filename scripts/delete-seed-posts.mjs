/**
 * Withdraws the seed feed posts recorded in seed/manifest.json with NIP-09
 * deletion requests signed by each post's author. Relays are best-effort:
 * anything that gets no acknowledgement stays in the manifest for a retry.
 *
 *   node scripts/delete-seed-posts.mjs --dry   # list, publish nothing
 *   node scripts/delete-seed-posts.mjs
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

const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
const keys = JSON.parse(await readFile(KEYS, "utf8"));
const posts = Array.isArray(manifest.posts) ? manifest.posts : [];

if (!posts.length) {
  console.log("No seed posts recorded in the manifest.");
  process.exit(0);
}

const kept = [];
for (const post of posts) {
  const key = keys[post.slug];
  if (!key) {
    console.log(`no key for ${post.slug}, keeping ${post.id}`);
    kept.push(post);
    continue;
  }
  const event = NT.finalizeEvent({
    kind: 5,
    created_at: now(),
    tags: [["e", post.id], ["k", "20"]],
    content: "seed post withdrawn",
  }, fromHex(key));

  if (DRY) {
    console.log(`would delete ${post.id} (${post.slug}, ${post.axis})`);
    kept.push(post);
    continue;
  }

  const acks = await publish(event);
  console.log(`${post.slug} ${post.axis} ${post.id.slice(0, 8)} ${acks}/${RELAYS.length} relays`);
  if (!acks) kept.push(post);
  await new Promise((resolve) => setTimeout(resolve, 400));
}

if (DRY) {
  console.log(`\n${posts.length} posts would be withdrawn.`);
} else {
  manifest.posts = kept;
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`\n${posts.length - kept.length} withdrawn, ${kept.length} kept for a retry.`);
}
