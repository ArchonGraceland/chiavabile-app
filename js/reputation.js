/**
 * Small, signed hurdles: vouches, invites, meet confirmations, jury votes,
 * appeals and the local rate budgets that keep the deck human.
 *
 * Everything is a public Nostr event so other clients can count it. Local
 * caches keep the deck fast.
 */

const K = {
  VOUCH: 30079,
  MEET: 30080,
  JURY: 30081,
  INVITE: 30082,
  APPEAL: 30083,
};

const DAY = 86400;
const CACHE_MS = 10 * 60 * 1000;
const ZERO_POW = "0".repeat(64);

const now = () => Math.floor(Date.now() / 1000);
const db = () => window.OpenDateDB || window.DB;
const relay = () => window.OpenDateRelay;

async function cacheGet(key) {
  const store = db();
  const hit = store ? await store.get(key) : null;
  if (!hit || Date.now() - hit.at > CACHE_MS) return null;
  return hit.value;
}

async function cacheSet(key, value) {
  const store = db();
  if (store) await store.set(key, { at: Date.now(), value });
  return value;
}

async function pubkey() {
  return window.app?.identity?.pubkey || "";
}

async function publish(kind, tags, content = "") {
  const identity = window.app?.identity;
  const engine = relay();
  if (!identity?.secretKey || !engine || !window.NostrTools) return null;
  const event = window.NostrTools.finalizeEvent({ kind, created_at: now(), tags, content }, identity.secretKey);
  await engine.publishEvent(event);
  return event;
}

async function fetchTagged(kind, target, limit = 20) {
  const engine = relay();
  if (!engine || !target) return [];
  const filter = { kinds: [kind], "#p": [target], limit };
  return engine.fetchEvents(filter);
}

async function fetchReplaceable(kind, d) {
  const engine = relay();
  if (!engine) return [];
  return engine.fetchEvents({ kinds: [kind], "#d": [d], limit: 5 });
}

const Reputation = {
  K,

  async deviceId() {
    const store = db();
    let id = store ? await store.get("device_id") : null;
    if (!id) {
      id = crypto.randomUUID();
      if (store) await store.set("device_id", id);
    }
    return id;
  },

  async ageDays(profile) {
    const since = profile?.first_published || profile?.created_at || profile?.updated_at || now();
    return Math.max(0, (now() - since) / DAY);
  },

  async isNew(profile) {
    return (await this.ageDays(profile)) < 7;
  },

  /** Vouch count from members older than 30 days. */
  async vouches(target) {
    const cached = await cacheGet(`vouches:${target}`);
    if (cached !== null) return cached;
    const events = await fetchTagged(K.VOUCH, target);
    const signers = new Set();
    for (const event of events) {
      const since = Number(event.tags?.find((tag) => tag[0] === "member_since")?.[1] || 0);
      if (since && now() - since >= 30 * DAY && event.pubkey !== target) signers.add(event.pubkey);
    }
    return cacheSet(`vouches:${target}`, signers.size);
  },

  async hasVouched(target) {
    const mine = await pubkey();
    if (!mine) return false;
    const store = db();
    const list = (store && (await store.get("my_vouches"))) || [];
    return list.includes(target);
  },

  async vouch(target) {
    const mine = await pubkey();
    if (!mine || mine === target) return false;
    if (await this.hasVouched(target)) return false;
    const me = window.app?.myProfile || {};
    const since = me.first_published || me.created_at || now();
    await publish(K.VOUCH, [["p", target], ["member_since", String(since)]], "vouch");
    const store = db();
    if (store) await store.set("my_vouches", [...((await store.get("my_vouches")) || []), target]);
    await cacheSet(`vouches:${target}`, (await this.vouches(target)) + 1);
    return true;
  },

  /** Confirmed meets, distinct people. */
  async meets(target) {
    const cached = await cacheGet(`meets:${target}`);
    if (cached !== null) return cached;
    const events = await fetchTagged(K.MEET, target, 50);
    return cacheSet(`meets:${target}`, new Set(events.map((event) => event.pubkey)).size);
  },

  async hasMet(target) {
    const store = db();
    return Boolean(store && (await store.get(`met:${target}`)));
  },

  async confirmMet(target) {
    const mine = await pubkey();
    if (!mine || mine === target || (await this.hasMet(target))) return false;
    await publish(K.MEET, [["p", target]], "met");
    const store = db();
    if (store) await store.set(`met:${target}`, now());
    return true;
  },

  /** Reports in the last 24 hours, only with valid tiered PoW. */
  async reports(target) {
    const cached = await cacheGet(`reports:${target}`);
    if (cached !== null) return cached;
    const events = await fetchTagged(1984, target, 30);
    const since = now() - DAY;
    const reporters = new Set();
    let count = 0;
    for (const event of events) {
      if (event.created_at < since || reporters.has(event.pubkey)) continue;
      const interaction = event.tags?.find((tag) => tag[0] === "interaction")?.[1] || "";
      const pow = window.OpenDateModeration.getPow(event.id || "");
      const needed = interaction === "discover_proximity" ? 22 : 20;
      if (pow < needed || interaction === "unverified_blind") continue;
      reporters.add(event.pubkey);
      count++;
    }
    return cacheSet(`reports:${target}`, count);
  },

  async hasAppeal(target) {
    const events = await fetchTagged(K.APPEAL, target, 5);
    const active = events.some((event) => now() - event.created_at < 7 * DAY);
    await cacheSet(`appeal:${target}`, active);
    return active;
  },

  /**
   * Hidden at three independent reports, unless a recent appeal exists.
   * Uses the cached count so the deck is not blocked by one relay query per
   * candidate; the trust strip refreshes the cache for the card on screen.
   */
  async hidden(target) {
    const cached = await cacheGet(`reports:${target}`);
    if (cached === null || cached < 3) return false;
    const appeal = await cacheGet(`appeal:${target}`);
    return !appeal;
  },

  async appeal() {
    const identity = window.app?.identity;
    const moderation = window.OpenDateModeration;
    if (!identity?.pubkey || !moderation) return false;
    const template = {
      kind: K.APPEAL,
      created_at: now(),
      tags: [["p", identity.pubkey], ["t", "appeal"]],
      content: "Appeal",
    };
    const mined = await moderation.minePowBackground(template, 20);
    const event = window.NostrTools.finalizeEvent(mined, identity.secretKey);
    await relay().publishEvent(event);
    await cacheSet(`reports:${identity.pubkey}`, 0);
    return true;
  },

  async invalidate(target) {
    const store = db();
    if (store) await store.del(`reports:${target}`);
  },

  async juryVote(target, reportId, keep) {
    await publish(K.JURY, [["p", target], ["e", reportId || ""], ["v", keep ? "keep" : "hide"]], keep ? "keep" : "hide");
    await cacheSet(`jury:${target}`, { at: Date.now(), value: keep ? "keep" : "hide" });
  },

  async myJuryVote(target) {
    const store = db();
    const votes = (store && (await store.get("jury_votes"))) || {};
    return votes[target] || "";
  },

  async recordJuryVote(target, keep) {
    const store = db();
    if (!store) return;
    const votes = (await store.get("jury_votes")) || {};
    votes[target] = keep ? "keep" : "hide";
    await store.set("jury_votes", votes);
  },

  /** Invite codes, 3 a month, minus one per bad invitee. */
  async invitesLeft() {
    const store = db();
    if (!store) return 0;
    const month = new Date().toISOString().slice(0, 7);
    const issued = ((await store.get("invites_issued")) || []).filter((item) => item.startsWith(month));
    const penalty = (await store.get("invite_penalty")) || 0;
    return Math.max(0, 3 - issued.length - penalty);
  },

  async createInvite() {
    if ((await this.invitesLeft()) <= 0) return "";
    const code = `CHIA-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const mine = await pubkey();
    const event = await publish(K.INVITE, [["d", code], ["p", mine]], "chiavabile invite");
    if (!event) return "";
    const store = db();
    const month = new Date().toISOString().slice(0, 7);
    await store.set("invites_issued", [...((await store.get("invites_issued")) || []), `${month}:${code}`]);
    return code;
  },

  async redeemInvite(code) {
    const clean = String(code || "").trim().toUpperCase();
    if (!clean) return "";
    const events = await fetchReplaceable(K.INVITE, clean);
    if (!events.length) return "";
    return events[0].pubkey;
  },

  /** Reply rate from locally counted incoming likes. */
  async replyRate() {
    const store = db();
    if (!store) return 0;
    const total = (await store.get("incoming_likes")) || 0;
    const answered = (await store.get("answered_likes")) || 0;
    return total ? Math.round((answered / total) * 100) : 0;
  },

  async recordIncomingLike() {
    const store = db();
    if (store) await store.set("incoming_likes", ((await store.get("incoming_likes")) || 0) + 1);
  },

  async recordAnsweredLike() {
    const store = db();
    if (store) await store.set("answered_likes", ((await store.get("answered_likes")) || 0) + 1);
  },

  /** Outgoing like budget: 10 new, 30 established, 100 verified and vouched. */
  async likeBudget() {
    const store = db();
    const profile = window.app?.myProfile || {};
    const age = await this.ageDays(profile);
    const vouched = (profile.vouched || 0) >= 2;
    let limit = age < 7 ? 10 : age < 30 ? 30 : 50;
    if (profile.verifiedSelfie && vouched) limit = 100;
    const day = new Date().toISOString().slice(0, 10);
    const used = ((store && (await store.get("likes_sent"))) || []).filter((item) => item.startsWith(day)).length;
    const incoming = (store && (await store.getAllLikes())) || [];
    const unanswered = Math.max(0, incoming.length - ((store && (await store.get("answered_likes"))) || 0));
    return { limit, used, left: Math.max(0, limit - used), unanswered, blocked: unanswered > 5 || used >= limit };
  },

  async recordLikeSent() {
    const store = db();
    if (!store) return;
    const day = new Date().toISOString().slice(0, 10);
    await store.set("likes_sent", [...((await store.get("likes_sent")) || []), `${day}:${Date.now()}`]);
  },

  async messageBudget() {
    const store = db();
    const age = await this.ageDays(window.app?.myProfile || {});
    const day = new Date().toISOString().slice(0, 10);
    const used = ((store && (await store.get("messages_sent"))) || []).filter((item) => item.startsWith(day)).length;
    return { limited: age < 7, limit: 10, used, left: Math.max(0, 10 - used) };
  },

  async recordMessageSent() {
    const store = db();
    if (!store) return;
    const day = new Date().toISOString().slice(0, 10);
    await store.set("messages_sent", [...((await store.get("messages_sent")) || []), `${day}:${Date.now()}`]);
  },

  /** Ranking for dense grids. */
  score(profile, trust) {
    const recent = profile.updated_at ? Math.max(0, 1 - (now() - profile.updated_at) / (7 * DAY)) : 0;
    return (profile.verifiedSelfie ? 4 : 0) + trust.vouches * 3 + trust.meets * 2 + (trust.replyRate || 0) / 50 + recent;
  },
};

window.ChiavabileReputation = Reputation;
