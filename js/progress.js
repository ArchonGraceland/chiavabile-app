/**
 * Progress posts: a photo and a line about the body, the mind or a service
 * somebody asked for. Text sits on relays as NIP-68 picture events (kind 20);
 * bytes sit on Blossom. Nothing passes through an app server.
 *
 * Service posts name who ended up better off and one of three directions:
 * peace, flourishing, transparency. Reactions are NIP-25 kind 7 and only
 * positive, one per man per post.
 */

if (typeof window === "undefined") globalThis.window = globalThis;

const K = {
  POST: 20,
  REACTION: 7,
};

const FEED_TAG = "chiavabile-progress";
const SEED_TAG = "chiavabile-progress-seed";
export const TEXT_LIMIT = 280;
export const MAX_IMAGES = 3;
const DAY = 86400;

const AXES = [
  { key: "body", label: "Body", hint: "Athletic work" },
  { key: "mind", label: "Mind", hint: "Intellectual work" },
  { key: "service", label: "Service", hint: "Work that leaves somebody better off" },
];
const AXIS_LABELS = Object.fromEntries(AXES.map((axis) => [axis.key, axis.label]));

/**
 * The three directions a service post can pull in, with sample text projects
 * under each. The samples are prompts, not a fixed list: a man writes his own
 * activity. Group events to join will sit beside them later.
 */
export const THEMES = [
  {
    key: "peace", label: "Peace and harmony",
    hint: "People who were strangers, or on opposite sides, sharing a room. At home or in the Holy Land.",
    projects: [
      { type: "Text project", text: "Summarising a Holy Land peace round in plain English" },
      { type: "Text project", text: "Tracking which Holy Land talks are still alive" },
    ],
  },
  {
    key: "flourishing", label: "Flourishing",
    hint: "Wages, learning, health, the commute: room for a life to grow.",
    projects: [
      { type: "Text project", text: "Auditing a subway platform for lights and leaks" },
      { type: "Text project", text: "Logging dirty subway cars and reporting them" },
    ],
  },
  {
    key: "transparency", label: "Transparency",
    hint: "Records and money an agency would rather keep quiet, checked in public.",
    projects: [
      { type: "Text project", text: "Auditing a city agency's budget with an AI read" },
      { type: "Text project", text: "Checking an agency's minutes against its spending" },
    ],
  },
];
export const SERVICE_PROJECTS = THEMES.flatMap((theme) =>
  theme.projects.map((project) => ({ theme: theme.key, ...project }))
);
export const THEME_LABELS = Object.fromEntries(THEMES.map((theme) => [theme.key, theme.label]));
export const BENEFICIARY_LIMIT = 60;

const now = () => Math.floor(Date.now() / 1000);
const db = () => window.OpenDateDB || window.DB;
const relay = () => window.OpenDateRelay;
const trim = (value, max) => String(value ?? "").trim().slice(0, max);
const dayKey = (at = now()) => new Date(at * 1000).toISOString().slice(0, 10);

/** Images arrive from the media pipeline already scrubbed and sized. */
export function normalizeImages(list) {
  return (Array.isArray(list) ? list : [])
    .filter((image) => image && typeof image.url === "string" && image.url)
    .slice(0, MAX_IMAGES)
    .map((image) => ({
      url: image.url.slice(0, 400),
      alt: trim(image.alt, 160),
      w: Math.max(0, Math.round(Number(image.w) || 0)),
      h: Math.max(0, Math.round(Number(image.h) || 0)),
    }));
}

export function emptyPost() {
  return { axis: "", text: "", images: [], beneficiary: "", theme: "" };
}

export function validatePost(post, at = now(), postedDays = []) {
  const errors = [];
  if (!AXIS_LABELS[post.axis]) errors.push("Pick body, mind or service.");
  if (!String(post.text || "").trim()) errors.push("Say what changed.");
  if (!post.images?.length) errors.push("Add a photo.");
  if (post.axis === "service" && !String(post.beneficiary || "").trim()) errors.push("Say who ends up better off.");
  if (post.axis === "service" && !THEME_LABELS[post.theme]) errors.push("Pick a direction for the deed.");
  if (post.text.length > TEXT_LIMIT) errors.push(`Keep it under ${TEXT_LIMIT} characters.`);
  if (at) {
    const day = dayKey(at);
    if (postedDays.includes(day)) errors.push("One post a day.");
  }
  return errors;
}

export const POST_TEXT_LIMIT = TEXT_LIMIT;
export const POST_MAX_IMAGES = MAX_IMAGES;

export function buildPostTemplate(post, geohash) {
  const tags = [
    ["t", FEED_TAG],
    ["t", `axis-${post.axis}`],
    ["g", String(geohash || "").slice(0, 4)],
  ];
  if (post.seed) tags.push(["t", SEED_TAG]);
  if (post.theme && THEME_LABELS[post.theme]) tags.push(["t", `theme-${post.theme}`]);
  if (post.axis === "service" && post.beneficiary) tags.push(["beneficiary", trim(post.beneficiary, BENEFICIARY_LIMIT)]);
  for (const image of normalizeImages(post.images)) {
    const imeta = ["imeta", `url ${image.url}`, "m image/jpeg"];
    if (image.w && image.h) imeta.push(`dim ${image.w}x${image.h}`);
    if (image.alt) imeta.push(`alt ${image.alt}`);
    tags.push(imeta);
  }

  return {
    kind: K.POST,
    created_at: now(),
    tags,
    content: trim(post.text, TEXT_LIMIT),
  };
}

export function parsePost(event) {
  if (!event || Number(event.kind) !== K.POST) return null;
  const tags = event.tags || [];
  const axisTag = tags.find((tag) => tag[0] === "t" && tag[1]?.startsWith("axis-"))?.[1] || "";
  const axis = axisTag.slice(5);
  if (!AXIS_LABELS[axis]) return null;
  const images = tags
    .filter((tag) => tag[0] === "imeta")
    .map((tag) => {
      const fields = new Map(tag.slice(1).map((part) => {
        const cut = part.indexOf(" ");
        return cut === -1 ? [part, ""] : [part.slice(0, cut), part.slice(cut + 1)];
      }));
      const dim = String(fields.get("dim") || "").split("x");
      return { url: fields.get("url") || "", alt: fields.get("alt") || "", w: Number(dim[0]) || 0, h: Number(dim[1]) || 0 };
    })
    .filter((image) => /^https?:\/\//i.test(image.url) || image.url.startsWith("data:image/"))
    .slice(0, MAX_IMAGES);
  return {
    id: event.id || "",
    pubkey: event.pubkey || "",
    created_at: Number(event.created_at) || 0,
    axis,
    text: String(event.content || "").slice(0, TEXT_LIMIT),
    images,
    beneficiary: trim(tags.find((tag) => tag[0] === "beneficiary")?.[1], BENEFICIARY_LIMIT),
    theme: tags.find((tag) => tag[0] === "t" && tag[1]?.startsWith("theme-"))?.[1]?.slice(6) || "",
    geohash: tags.find((tag) => tag[0] === "g")?.[1] || "",
    seed: tags.some((tag) => tag[0] === "t" && tag[1] === SEED_TAG),
  };
}

export function buildReactionTemplate(post) {
  return {
    kind: K.REACTION,
    created_at: now(),
    tags: [["e", post.id], ["p", post.pubkey], ["k", String(K.POST)]],
    content: "+",
  };
}

export function parseReaction(event) {
  if (!event || Number(event.kind) !== K.REACTION) return null;
  const postId = (event.tags || []).find((tag) => tag[0] === "e")?.[1] || "";
  if (!postId) return null;
  return { postId, pubkey: event.pubkey || "", created_at: Number(event.created_at) || 0, positive: String(event.content || "+").trim() !== "-" };
}

const Progress = {
  K, AXES, AXIS_LABELS, THEMES, THEME_LABELS, TEXT_LIMIT, MAX_IMAGES, BENEFICIARY_LIMIT,

  emptyPost,
  normalizeImages,
  validatePost,
  buildPostTemplate,
  parsePost,
  buildReactionTemplate,
  parseReaction,

  async list(limit = 60) {
    const store = db();
    if (!store?.getAllKV) return [];
    const deleted = await this.deleted();
    const rows = await store.getAllKV();
    return rows
      .filter((row) => String(row.key).startsWith("progress:"))
      .map((row) => row.value)
      .filter((post) => post?.id && !deleted.has(post.id))
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, limit);
  },

  async deleted() {
    const store = db();
    const list = (store && (await store.get("progress_deleted"))) || [];
    return new Set(list);
  },

  async markDeleted(ids) {
    if (!ids?.length) return;
    const store = db();
    if (!store) return;
    const list = (await store.get("progress_deleted")) || [];
    await store.set("progress_deleted", [...new Set([...list, ...ids])].slice(-1000));
  },

  /** NIP-09 deletions of kind 20 events. */
  async ingestDeletion(event) {
    if (!event || Number(event.kind) !== 5) return [];
    const ids = (event.tags || []).filter((tag) => tag[0] === "e").map((tag) => tag[1]).filter(Boolean);
    await this.markDeleted(ids);
    return ids;
  },

  async byAuthor(pubkey, limit = 3) {
    return (await this.list(200)).filter((post) => post.pubkey === pubkey).slice(0, limit);
  },

  async getPost(id) {
    const store = db();
    return (store && (await store.get(`progress:${id}`))) || null;
  },

  async savePost(post) {
    const store = db();
    if (store) await store.set(`progress:${post.id}`, post);
    return post;
  },

  async reactions(postId) {
    const store = db();
    return (store && (await store.get(`progress_rx:${postId}`))) || {};
  },

  async allReactions() {
    const store = db();
    if (!store?.getAllKV) return {};
    const rows = await store.getAllKV();
    const map = {};
    for (const row of rows) {
      if (String(row.key).startsWith("progress_rx:")) map[row.key.slice("progress_rx:".length)] = row.value || {};
    }
    return map;
  },

  async saveReaction(postId, pubkey) {
    const store = db();
    if (!store) return;
    const map = (await store.get(`progress_rx:${postId}`)) || {};
    map[pubkey] = now();
    await store.set(`progress_rx:${postId}`, map);
  },

  async postedToday() {
    const store = db();
    return (store && (await store.get("progress_days"))) || [];
  },

  async canPost() {
    const profile = window.app?.myProfile || {};
    if (!profile.verifiedSelfie) return { ok: false, reason: "Camera verification first; the feed runs on faces." };
    const days = await this.postedToday();
    if (days.includes(dayKey())) return { ok: false, reason: "One post a day. Come back tomorrow." };
    return { ok: true, reason: "" };
  },

  async publishPost(post, geohash) {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || !engine || !window.NostrTools) return null;
    const event = window.NostrTools.finalizeEvent(buildPostTemplate(post, geohash), identity.secretKey);
    const saved = this.parseEvent(event);
    if (!saved) return null;
    await this.savePost(saved);
    const days = await this.postedToday();
    const store = db();
    if (store) await store.set("progress_days", [...new Set([...days, dayKey()])]);
    await engine.publishEvent(event);
    return saved;
  },

  parseEvent(event) {
    return parsePost(event);
  },

  async react(post) {
    const identity = window.app?.identity;
    const engine = relay();
    if (!identity?.secretKey || !engine || !window.NostrTools || !post?.id) return false;
    if (post.pubkey === identity.pubkey) return false;
    const existing = await this.reactions(post.id);
    if (existing[identity.pubkey]) return false;
    const event = window.NostrTools.finalizeEvent(buildReactionTemplate(post), identity.secretKey);
    await this.saveReaction(post.id, identity.pubkey);
    await engine.publishEvent(event);
    return true;
  },

  async fetchReactions(posts) {
    const ids = (posts || []).map((post) => post.id).filter(Boolean).slice(0, 40);
    if (!ids.length) return;
    const engine = relay();
    if (!engine) return;
    const events = await engine.fetchEvents({ kinds: [K.REACTION], "#e": ids }, 200);
    for (const event of events) {
      const reaction = parseReaction(event);
      if (!reaction?.positive) continue;
      await this.saveReaction(reaction.postId, reaction.pubkey);
    }
  },

  async fetchAuthor(pubkey) {
    const engine = relay();
    if (!engine || !pubkey) return [];
    const events = await engine.fetchEvents({ kinds: [K.POST], authors: [pubkey], "#t": [FEED_TAG] }, 10);
    const saved = [];
    for (const event of events) {
      const post = parsePost(event);
      if (post) saved.push(await this.savePost(post));
    }
    return saved;
  },
};

export const progressApi = Progress;

window.ChiavabileProgress = Progress;
