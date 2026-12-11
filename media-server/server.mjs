/**
 * Minimal Blossom BUD-01 server.
 *
 * One job: accept signed photo uploads, serve them back, delete them.
 * No database. Files on disk under MEDIA_DIR, named by SHA-256.
 */

import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { verifyEvent } from "nostr-tools";

const PORT = Number(process.env.PORT || 8787);
const MEDIA_DIR = resolve(process.env.MEDIA_DIR || "./media-data");
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");
const MAX_BYTES = Number(process.env.MAX_BYTES || 8 * 1024 * 1024);
const ALLOW_ORIGIN = process.env.ALLOWED_ORIGINS || "*";
const ALLOWED_PUBKEYS = new Set((process.env.ALLOWED_PUBKEYS || "").split(",").map((key) => key.trim()).filter(Boolean));
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_HOUR || 120);

const TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const EXT_TYPES = Object.fromEntries(Object.entries(TYPES).map(([type, ext]) => [ext, type]));

const hits = new Map();

function cors(req) {
  const origin = req.headers.origin || "";
  const allowed = ALLOW_ORIGIN === "*" || ALLOW_ORIGIN.split(",").map((item) => item.trim()).includes(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? (ALLOW_ORIGIN === "*" ? "*" : origin) : "null",
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers": "Content-Type, Content-Length, ETag",
  };
}

function send(req, res, status, body = "", headers = {}) {
  res.writeHead(status, {
    ...cors(req),
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(body);
}

function json(req, res, status, value) {
  send(req, res, status, JSON.stringify(value), { "Content-Type": "application/json; charset=utf-8" });
}

function rateLimited(ip) {
  const now = Date.now();
  const windowStart = now - 60 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((time) => time > windowStart);
  if (list.length >= RATE_LIMIT) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

function hash(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function sniff(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (buffer.subarray(0, 3).toString() === "GIF") return "image/gif";
  return "";
}

function authEvent(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Nostr ")) return null;
  try {
    return JSON.parse(Buffer.from(header.slice(6), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function tag(event, name) {
  return (event.tags || []).find((item) => item[0] === name)?.[1];
}

function verifyAuth(req, action, sha) {
  const event = authEvent(req);
  if (!event || event.kind !== 24242) return { ok: false, status: 401, error: "Missing or invalid authorization." };
  if (!verifyEvent(event)) return { ok: false, status: 401, error: "Bad signature." };
  if (ALLOWED_PUBKEYS.size && !ALLOWED_PUBKEYS.has(event.pubkey)) {
    return { ok: false, status: 403, error: "This key is not allowed." };
  }
  if (tag(event, "t") !== action) return { ok: false, status: 401, error: `Authorization must be for ${action}.` };
  if (sha && tag(event, "x") !== sha) return { ok: false, status: 401, error: "Authorization is for another blob." };
  const expiration = Number(tag(event, "expiration") || 0);
  if (expiration && expiration < Math.floor(Date.now() / 1000)) {
    return { ok: false, status: 401, error: "Authorization expired." };
  }
  return { ok: true, event };
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function safeName(name) {
  return /^[a-f0-9]{64}\.(jpg|png|webp|gif)$/.test(name) ? name : "";
}

async function upload(req, res, ip) {
  if (rateLimited(ip)) return json(req, res, 429, { error: "Slow down." });
  let buffer;
  try {
    buffer = await body(req);
  } catch {
    return json(req, res, 413, { error: `Larger than ${MAX_BYTES} bytes.` });
  }
  const type = sniff(buffer);
  if (!type) return json(req, res, 415, { error: "JPEG, PNG, WebP or GIF only." });
  const sha = hash(buffer);
  const auth = verifyAuth(req, "upload", sha);
  if (!auth.ok) return json(req, res, auth.status, { error: auth.error });
  const declared = Number(tag(auth.event, "size") || buffer.length);
  if (declared !== buffer.length) return json(req, res, 400, { error: "Size tag does not match the body." });

  const ext = TYPES[type];
  const final = join(MEDIA_DIR, sha + ext);
  const temp = join(MEDIA_DIR, `.tmp-${randomBytes(6).toString("hex")}`);
  await writeFile(temp, buffer, { mode: 0o644 });
  await rename(temp, final);

  return json(req, res, 200, {
    url: `${PUBLIC_BASE_URL}/${sha}${ext}`,
    sha256: sha,
    size: buffer.length,
    type,
    uploaded: Math.floor(Date.now() / 1000),
  });
}

async function blob(req, res, name, headOnly) {
  const safe = safeName(name);
  if (!safe) return send(req, res, 404, "Not found");
  const path = join(MEDIA_DIR, safe);
  let info;
  try {
    info = await stat(path);
  } catch {
    return send(req, res, 404, "Not found");
  }
  const ext = extname(safe);
  res.writeHead(200, {
    ...cors(req),
    "Content-Type": EXT_TYPES[ext],
    "Content-Length": String(info.size),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    ETag: `"${safe.replace(/\..*$/, "")}"`,
  });
  if (headOnly) return res.end();
  createReadStream(path).pipe(res);
}

async function remove(req, res, name) {
  const safe = safeName(name);
  if (!safe) return json(req, res, 404, { error: "Not found" });
  const sha = safe.replace(/\..*$/, "");
  const auth = verifyAuth(req, "delete", sha);
  if (!auth.ok) return json(req, res, auth.status, { error: auth.error });
  try {
    await unlink(join(MEDIA_DIR, safe));
  } catch {
    return json(req, res, 404, { error: "Not found" });
  }
  return json(req, res, 200, { deleted: sha });
}

await mkdir(MEDIA_DIR, { recursive: true });

createServer(async (req, res) => {
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown";
  const url = new URL(req.url || "/", PUBLIC_BASE_URL);
  const path = url.pathname;

  if (req.method === "OPTIONS") return send(req, res, 204);

  try {
    if (path === "/" || path === "/.well-known/blossom") {
      return json(req, res, 200, {
        name: process.env.SERVER_NAME || "chiavabile media",
        description: "Blossom BUD-01 photo host",
        maxBytes: MAX_BYTES,
        types: Object.keys(TYPES),
      });
    }
    if (path === "/upload" && req.method === "PUT") return await upload(req, res, ip);
    if (path.startsWith("/") && req.method === "GET") return await blob(req, res, path.slice(1), false);
    if (path.startsWith("/") && req.method === "HEAD") return await blob(req, res, path.slice(1), true);
    if (path.startsWith("/") && req.method === "DELETE") return await remove(req, res, path.slice(1));
    return json(req, res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    return json(req, res, 500, { error: "Server error." });
  }
}).listen(PORT, process.env.HOST || "0.0.0.0", () => {
  console.log(`chiavabile media on ${PUBLIC_BASE_URL} (${MEDIA_DIR})`);
});
