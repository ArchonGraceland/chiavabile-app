if (typeof window === "undefined") globalThis.window = globalThis;

/**
 * Photo hosting settings.
 *
 * mode:
 *   defaults - upload to the public Blossom servers
 *   own      - upload only to the member's own Blossom server
 *   local    - no upload, small thumbnails only, originals on this device
 */

export const DEFAULT_SERVERS = ["https://blossom.primal.net", "https://blossom.nostr.build"];

const KEY = "media_settings";

export function defaultMediaSettings() {
  return {
    mode: "defaults",
    ownServer: "",
    mirrorToDefaults: true,
    servers: DEFAULT_SERVERS.slice(),
  };
}

export async function getMediaSettings() {
  const db = window.OpenDateDB || window.DB;
  if (!db) return defaultMediaSettings();
  const saved = await db.get(KEY);
  return { ...defaultMediaSettings(), ...(saved || {}) };
}

export async function saveMediaSettings(settings) {
  const db = window.OpenDateDB || window.DB;
  if (db) await db.set(KEY, settings);
  return settings;
}

/** Servers a new upload should target, in order. */
export function uploadTargets(settings) {
  if (settings.mode === "local") return [];
  if (settings.mode === "own") {
    const own = normalizeServer(settings.ownServer);
    if (!own) return [];
    return settings.mirrorToDefaults ? [own, ...DEFAULT_SERVERS] : [own];
  }
  return settings.servers && settings.servers.length ? settings.servers : DEFAULT_SERVERS;
}

export function normalizeServer(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return "";
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function ownServerOk(settings) {
  return settings.mode !== "own" || Boolean(normalizeServer(settings.ownServer));
}

window.ChiavabileMediaSettings = {
  DEFAULT_SERVERS, defaultMediaSettings, getMediaSettings, saveMediaSettings,
  uploadTargets, normalizeServer, ownServerOk,
};
