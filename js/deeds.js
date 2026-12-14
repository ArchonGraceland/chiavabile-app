/**
 * Group deeds: small, time-boxed jobs with a beneficiary, a place and a
 * visible result. Deeds ride public Nostr events so a guest list survives a
 * cleared browser, while the local cache keeps the board readable offline.
 *
 * Kinds follow the trust set: 30084 deed (addressable by slug), 30085 RSVP
 * (addressable per attendee and deed) and 30086 done (host-signed).
 */

if (typeof window === "undefined") globalThis.window = globalThis;

const K = {
  DEED: 30084,
  RSVP: 30085,
  DONE: 30086,
};

const HOUR = 3600;
const DAY = 86400;
const GEOPREFIX = 4;

const LIMITS = {
  title: 60,
  beneficiary: 40,
  task: 160,
  place: 60,
  tools: 120,
  role: 160,
  theme: 20,
};

export const LIMIT = { fields: LIMITS, minutesMin: 60, minutesMax: 180, seatsMin: 2, seatsMax: 8, hideAfter: 3 * HOUR };
const THEMES = ["peace", "wages", "debt", "records"];

const now = () => Math.floor(Date.now() / 1000);
const db = () => window.OpenDateDB || window.DB;
const relay = () => window.OpenDateRelay;

const trim = (value, max) => String(value ?? "").trim().slice(0, max);
const num = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

/** Random, stable address for a deed. */
function newSlug() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes).map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 10);
}

export function emptyDeed(locationLabel = "", geohash = "") {
  return {
    v: 1,
    title: "",
    beneficiary: "",
    task: "",
    place: locationLabel,
    geohash: (geohash || "").slice(0, GEOPREFIX),
    start: now() + DAY,
    minutes: 120,
    seats: 4,
    tools: "",
    role: "",
    theme: "",
  };
}

export function normalizeDeed(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const deed = {
    v: 1,
    title: trim(src.title, LIMITS.title),
    beneficiary: trim(src.beneficiary, LIMITS.beneficiary),
    task: trim(src.task, LIMITS.task),
    place: trim(src.place, LIMITS.place),
    geohash: trim(src.geohash, GEOPREFIX).toLowerCase(),
    start: num(src.start, 0, Number.MAX_SAFE_INTEGER, now() + DAY),
    minutes: num(src.minutes, LIMIT.minutesMin, LIMIT.minutesMax, 120),
    seats: num(src.seats, LIMIT.seatsMin, LIMIT.seatsMax, 4),
    tools: trim(src.tools, LIMITS.tools),
    role: trim(src.role, LIMITS.role),
    theme: THEMES.includes(src.theme) ? src.theme : "",
  };
  return deed;
}

/** Validation errors that block publishing. A deed is a promise, so every field is required. */
export function validateDeed(deed, at = now()) {
  const errors = [];
  if (!deed.title) errors.push("Name the job in a few words.");
  if (!deed.beneficiary) errors.push("Say who asked for it.");
  if (!deed.task) errors.push("Describe what gets finished.");
  if (!deed.place) errors.push("Name the place.");
  if (!deed.geohash) errors.push("Set the city.");
  if (deed.start < at + HOUR) errors.push("Start at least an hour from now.");
  if (deed.start > at + 60 * DAY) errors.push("Keep it inside two months.");
  if (deed.minutes < LIMIT.minutesMin || deed.minutes > LIMIT.minutesMax) errors.push("A deed runs 60 to 180 minutes.");
  if (deed.seats < LIMIT.seatsMin || deed.seats > LIMIT.seatsMax) errors.push("Use two to eight seats.");
  return errors;
}

/**
 * Hosting rules: verified or vouched twice, and a low open-deed cap until the
 * man has hosted once.
 */
export function canHost(profile = {}, openCount = 0, doneCount = 0) {
  const eligible = Boolean(profile.verifiedSelfie) || Number(profile.vouched) >= 2;
  if (!eligible) return { ok: false, reason: "Verify your camera or collect two vouches before hosting." };
  const limit = doneCount > 0 ? 4 : 2;
  if (openCount >= limit) return { ok: false, reason: `Finish or delete one first. Open deeds are capped at ${limit}.` };
  return { ok: true, reason: "" };
}

export const deedAtag = (host, slug) => `${K.DEED}:${host}:${slug}`;

export function parseAtag(atag) {
  const [kind, host, slug] = String(atag || "").split(":");
  if (Number(kind) !== K.DEED || !host || !slug) return null;
  return { host, slug };
}

/** open | soon | live | past */
export function deedState(deed, at = now()) {
  if (at >= deed.start + LIMIT.hideAfter) return "past";
  if (at >= deed.start) return "live";
  if (deed.start - at < DAY) return "soon";
  return "open";
}

export function isVisible(deed, at = now()) {
  return deedState(deed, at) !== "past";
}

/** Latest RSVP per pubkey; an `out` removes the man from the seat count. */
export function attendeeSet(rsvps = []) {
  const latest = new Map();
  for (const rsvp of rsvps) {
    if (!rsvp?.pubkey) continue;
    const seen = latest.get(rsvp.pubkey);
    if (!seen || (rsvp.created_at || 0) >= (seen.created_at || 0)) latest.set(rsvp.pubkey, rsvp);
  }
  return new Set([...latest.values()].filter((rsvp) => rsvp.state !== "out").map((rsvp) => rsvp.pubkey));
}

export function seatsLeft(deed, rsvps = []) {
  return Math.max(0, deed.seats - attendeeSet(rsvps).size);
}

/** Under two hands inside 24 hours reads as a call for help, not a warning. */
export function needsHands(deed, rsvps = [], at = now()) {
  const state = deedState(deed, at);
  return (state === "soon" || state === "open") && deed.start - at < DAY && attendeeSet(rsvps).size < 2;
}

export function initialOf(name) {
  const clean = String(name || "").trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export function formatWhen(start, at = now()) {
  const date = new Date(start * 1000);
  const day = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const today = new Date(at * 1000).toDateString() === date.toDateString();
  const tomorrow = new Date((at + DAY) * 1000).toDateString() === date.toDateString();
  return `${today ? "Today" : tomorrow ? "Tomorrow" : day} · ${time}`;
}

export function formatDay(start) {
  return new Date(start * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const localizeGeohash = (geohash) => String(geohash || "").slice(0, GEOPREFIX);

export function buildDeedTemplate(deed, geohash) {
  const clean = normalizeDeed(deed);
  clean.geohash = localizeGeohash(geohash || clean.geohash);
  const tags = [
    ["d", deed.slug || newSlug()],
    ["g", clean.geohash],
    ["g", clean.geohash.slice(0, 3)],
    ["t", "chiavabile-deed"],
    ["expiration", String(clean.start + LIMIT.hideAfter)],
  ];
  if (clean.theme) tags.push(["t", `theme-${clean.theme}`]);
  return { kind: K.DEED, created_at: now(), tags, content: JSON.stringify(clean) };
}

export function buildRsvpTemplate(deed, slug, state = "in") {
  const host = deed.host || deed.pubkey;
  return {
    kind: K.RSVP,
    created_at: now(),
    tags: [
      ["d", `${host.slice(0, 8)}:${slug}`],
      ["a", deedAtag(host, slug)],
      ["p", host],
      ["g", deed.geohash],
      ["expiration", String(deed.start + LIMIT.hideAfter)],
    ],
    content: JSON.stringify({ v: 1, state }),
  };
}

export function buildDoneTemplate(deed, slug, line, photo = "") {
  const host = deed.host || deed.pubkey;
  const tags = [
    ["d", slug],
    ["a", deedAtag(host, slug)],
    ["p", host],
    ["g", deed.geohash],
    ["t", "chiavabile-deed-done"],
  ];
  if (photo) tags.push(["x", photo]);
  return {
    kind: K.DONE,
    created_at: now(),
    tags,
    content: JSON.stringify({ v: 1, line: trim(line, 160), photo: trim(photo, 300) }),
  };
}

export function parseDeed(event) {
  if (!event || Number(event.kind) !== K.DEED) return null;
  let body;
  try {
    body = JSON.parse(event.content);
  } catch {
    return null;
  }
  const deed = normalizeDeed(body);
  deed.slug = String((event.tags || []).find((tag) => tag[0] === "d")?.[1] || "").slice(0, 32);
  deed.host = event.pubkey || "";
  deed.created_at = Number(event.created_at) || 0;
  if (!deed.slug || !deed.host) return null;
  return deed;
}

export function parseRsvp(event) {
  if (!event || Number(event.kind) !== K.RSVP) return null;
  const atag = (event.tags || []).find((tag) => tag[0] === "a")?.[1] || "";
  const parsed = parseAtag(atag);
  if (!parsed) return null;
  let body = {};
  try {
    body = JSON.parse(event.content);
  } catch {}
  return {
    atag,
    pubkey: event.pubkey || "",
    state: body.state === "out" ? "out" : "in",
    created_at: Number(event.created_at) || 0,
  };
}

export function parseDone(event) {
  if (!event || Number(event.kind) !== K.DONE) return null;
  const atag = (event.tags || []).find((tag) => tag[0] === "a")?.[1] || "";
  const parsed = parseAtag(atag);
  if (!parsed) return null;
  let body = {};
  try {
    body = JSON.parse(event.content);
  } catch {}
  return {
    atag,
    pubkey: event.pubkey || "",
    line: trim(body.line, 160),
    photo: trim(body.photo, 300),
    created_at: Number(event.created_at) || 0,
  };
}

const DEED_KEY = "deed:";
const RSVP_KEY = "rsvp:";
const DONE_KEY = "done:";

async function entries(prefix) {
  const store = db();
  if (!store || !store.getAllKV) return [];
  const rows = await store.getAllKV();
  return rows.filter((row) => typeof row.key === "string" && row.key.startsWith(prefix));
}

// RSVP writes for one deed can land in the same tick; chain them so a
// read-modify-write of the list cannot drop a guest.
const rsvpChains = new Map();

function serialize(atag, work) {
  const previous = rsvpChains.get(atag) || Promise.resolve();
  const next = previous.then(work, work);
  rsvpChains.set(atag, next);
  next.finally(() => {
    if (rsvpChains.get(atag) === next) rsvpChains.delete(atag);
  });
  return next;
}

const Deeds = {
  K,
  LIMIT,
  THEMES,

  emptyDeed,
  normalizeDeed,
  validateDeed,
  canHost,
  deedAtag,
  parseAtag,
  deedState,
  isVisible,
  attendeeSet,
  seatsLeft,
  needsHands,
  initialOf,
  formatWhen,
  formatDay,
  buildDeedTemplate,
  buildRsvpTemplate,
  buildDoneTemplate,
  parseDeed,
  parseRsvp,
  parseDone,

  async list() {
    const rows = await entries(DEED_KEY);
    return rows.map((row) => row.value).filter((deed) => deed?.host && deed?.slug).sort((a, b) => a.start - b.start);
  },

  async mine() {
    const id = window.app?.identity?.pubkey;
    return (await this.list()).filter((deed) => deed.host === id);
  },

  async saveDeed(deed) {
    const store = db();
    if (store) await store.set(DEED_KEY + deedAtag(deed.host, deed.slug), deed);
    return deed;
  },

  async getDeed(atag) {
    const store = db();
    return (store && (await store.get(DEED_KEY + atag))) || null;
  },

  async rsvps(atag) {
    const store = db();
    return (store && (await store.get(RSVP_KEY + atag))) || [];
  },

  async allRsvps() {
    const rows = await entries(RSVP_KEY);
    return Object.fromEntries(rows.map((row) => [row.key.slice(RSVP_KEY.length), row.value]));
  },

  saveRsvp(rsvp) {
    return serialize(rsvp.atag, async () => {
      const store = db();
      if (!store) return;
      const list = (await store.get(RSVP_KEY + rsvp.atag)) || [];
      const next = list.filter((item) => item.pubkey !== rsvp.pubkey);
      next.push(rsvp);
      await store.set(RSVP_KEY + rsvp.atag, next);
    });
  },

  async doneFor(atag) {
    const store = db();
    return (store && (await store.get(DONE_KEY + atag))) || null;
  },

  async allDone() {
    const rows = await entries(DONE_KEY);
    return Object.fromEntries(rows.map((row) => [row.key.slice(DONE_KEY.length), row.value]));
  },

  async lastDone(host) {
    const rows = Object.values(await this.allDone())
      .filter((done) => done.host === host)
      .sort((a, b) => b.created_at - a.created_at);
    return rows[0] || null;
  },

  async saveDone(done) {
    const store = db();
    if (store) await store.set(DONE_KEY + done.atag, done);
  },

  async publishDeed(deed) {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || !engine || !window.NostrTools) return null;
    const template = buildDeedTemplate(deed, deed.geohash);
    const event = window.NostrTools.finalizeEvent(template, identity.secretKey);
    const saved = parseDeed(event);
    await this.saveDeed(saved);
    await engine.publishEvent(event);
    return saved;
  },

  async rsvp(deed, state = "in") {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || !engine || !window.NostrTools) return null;
    const template = buildRsvpTemplate(deed, deed.slug, state);
    const event = window.NostrTools.finalizeEvent(template, identity.secretKey);
    const saved = parseRsvp(event);
    await this.saveRsvp(saved);
    await engine.publishEvent(event);
    return saved;
  },

  async markDone(deed, line, photo = "") {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || identity.pubkey !== deed.host || !engine || !window.NostrTools) return null;
    const event = window.NostrTools.finalizeEvent(buildDoneTemplate(deed, deed.slug, line, photo), identity.secretKey);
    const done = parseDone(event);
    const record = { ...done, host: deed.host };
    await this.saveDone(record);
    await engine.publishEvent(event);
    return record;
  },

  async deleteDeed(deed) {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || identity.pubkey !== deed.host || !engine || !window.NostrTools) return false;
    const event = window.NostrTools.finalizeEvent({
      kind: 5,
      created_at: now(),
      tags: [["a", deedAtag(deed.host, deed.slug)], ["k", String(K.DEED)]],
      content: "deed withdrawn",
    }, identity.secretKey);
    await engine.publishEvent(event);
    const store = db();
    if (store) await store.del(DEED_KEY + deedAtag(deed.host, deed.slug));
    return true;
  },
};

window.ChiavabileDeeds = Deeds;
