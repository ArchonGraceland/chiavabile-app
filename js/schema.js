if (typeof window === "undefined") globalThis.window = globalThis;

/**
 * Profile schema, defaults and the relay publish budget.
 *
 * nos.lol and nostr.mom reject events over ~64 KB, so a published profile must
 * stay well below that. Photos are URLs in server mode; local mode publishes
 * small thumbnails and the budget guard drops them before a relay rejection.
 */

export const PROFILE_VERSION = 2;
export const PUBLISH_BUDGET = 55000;
export const MAX_PHOTOS = 6;
export const MAX_LOCAL_PHOTOS = 3;

export const LOOKING_FOR = [
  "Chat",
  "Dates",
  "Fun now",
  "Friends",
  "Long-term",
  "Activity partner",
];

export const BODY_TYPES = [
  "Slim",
  "Toned",
  "Average",
  "Muscular",
  "Stocky",
  "Bear",
  "Chubby",
];

export const POSITIONS = [
  "Top",
  "Vers top",
  "Versatile",
  "Vers bottom",
  "Bottom",
  "Side",
];

export const ENDOWMENT = ["Small", "Average", "Large", "XL"];

export const RELATIONSHIP = ["Single", "Open relationship", "Partnered", "Married", "Complicated"];

export const HIV_STATUS = ["Negative", "Positive, undetectable", "Positive", "Unknown"];

export const YES_NO = ["Yes", "No", "Sometimes"];

export const PREP = ["On PrEP", "Not on PrEP", "Interested"];

export const TESTED = ["This month", "1-3 months ago", "3-6 months ago", "Over 6 months ago", "Never"];

export const LANGUAGES = ["Italian", "English", "French", "Spanish", "German", "Portuguese", "Other"];

/** What a man wants from a first meeting, in plain words. */
export const INTENT = [
  { value: "training", label: "Training partner" },
  { value: "company", label: "Company" },
  { value: "service", label: "A deed together" },
];

export const INTENT_LABELS = Object.fromEntries(INTENT.map((item) => [item.value, item.label]));

export const PRACTICE_LIMIT = 80;

/**
 * Question starters that point at something visible in a profile rather than
 * at a category. The owner overwrites them with anything more specific.
 */
export const PROMPT_IDEAS = [
  "The tattoo on my arm",
  "The kitchen in the last photo",
  "Why I moved here",
  "The record I play too often",
  "My grandmother's chair",
  "Saturdays at the river",
  "The worst haircut I ever had",
  "What is in the blue tin",
];

export const PROMPT_Q_LIMIT = 80;

/** Concrete group deeds. Themes stay implicit; the lead word is the only label. */
export const DEED_IDEAS = [
  { theme: "peace", text: "Sorting donations for a resettlement centre" },
  { theme: "peace", text: "Kitchen shift at the veterans' drop-in" },
  { theme: "wages", text: "Intake desk at the wage-theft clinic" },
  { theme: "wages", text: "Sunday shift at the workers' co-op cafe" },
  { theme: "debt", text: "Debt advice desk at the library" },
  { theme: "debt", text: "Reading a loan letter for a neighbour" },
  { theme: "records", text: "Transcribing the council minutes" },
  { theme: "records", text: "Budget-watch meeting at the town hall" },
];

/**
 * The scale: rizz, vibe, drip and scene, read as a short OCEAN sketch.
 * Rizz is openness and extraversion, vibe is warmth and steadiness, drip is
 * conscientiousness, and scene is the gay-specific one: comfort with types,
 * scenes and effort. Bands, never decimals, carry the public copy.
 */
export const SELF_AXES = [
  { key: "rizz", label: "Rizz", hint: "Openness and extraversion" },
  { key: "vibe", label: "Vibe", hint: "Warmth and steadiness" },
  { key: "drip", label: "Drip", hint: "Care and follow-through" },
  { key: "scene", label: "Scene", hint: "Types, new places, effort over polish" },
];

export const SELF_BANDS = {
  rizz: {
    low: "Better one-to-one, once the room thins.",
    mid: "Warm once someone else opens.",
    high: "Says hello first; says yes to the plan.",
  },
  vibe: {
    low: "Reads the room sharply; needs a minute after a snub.",
    mid: "Even company, with a temper if pushed.",
    high: "Steady company; doesn't keep score.",
  },
  drip: {
    low: "Improvises; charm carries the upkeep.",
    mid: "Cleans up well when it counts.",
    high: "Turns up, keeps the details.",
  },
  scene: {
    low: "Guest list — the type comes first.",
    mid: "Warms up beyond his usual.",
    high: "Open scene — talks to all three of them.",
  },
};

/** Five-point agreement. Eight reverse-keyed items keep the answers honest. */
export const SELF_ITEMS = [
  { axis: "rizz", text: "I open conversations with men I have never met." },
  { axis: "rizz", text: "I say yes to a plan invented an hour ago." },
  { axis: "rizz", text: "I ask questions about lives unlike mine." },
  { axis: "rizz", text: "I stick to the same three places and the same kind of man.", reverse: true },
  { axis: "vibe", text: "People tell me I am easy to be around." },
  { axis: "vibe", text: "A slow reply does not change my mood." },
  { axis: "vibe", text: "I repair quickly after a small clash." },
  { axis: "vibe", text: "One cold look and my evening is ruined.", reverse: true },
  { axis: "drip", text: "My shoes and hands are cared for." },
  { axis: "drip", text: "I turn up when I said I would." },
  { axis: "drip", text: "I finish what I start, even when it stops being fun." },
  { axis: "drip", text: "My flat is a museum of unfinished projects.", reverse: true },
  { axis: "scene", text: "A jock, a bear and a twink walk into a bar; I would talk to all three." },
  { axis: "scene", text: "A man in a mesh top and track shoes holds my attention all night." },
  { axis: "scene", text: "Effort beats polish: the badly dressed man who tries outranks the handsome man who coasts." },
  { axis: "scene", text: "I check the type before the face.", reverse: true },
];

/** Band of a 1-5 axis score: low, mid or high; empty when unset. */
export function selfBand(score) {
  const n = Number(score) || 0;
  if (n <= 0) return "";
  if (n < 2.5) return "low";
  if (n < 3.6) return "mid";
  return "high";
}

/** Axis scores (one decimal, 0 when the four items are not all answered). */
export function selfScores(answers) {
  const out = { rizz: 0, vibe: 0, drip: 0, scene: 0 };
  const list = Array.isArray(answers) ? answers : [];
  for (const axis of SELF_AXES) {
    const picks = SELF_ITEMS
      .map((item, index) => ({ item, value: Number(list[index]) || 0 }))
      .filter((entry) => entry.item.axis === axis.key);
    if (picks.length !== 4 || picks.some((entry) => entry.value < 1 || entry.value > 5)) continue;
    const total = picks.reduce((sum, entry) => sum + (entry.item.reverse ? 6 - entry.value : entry.value), 0);
    out[axis.key] = Math.round((total / 4) * 10) / 10;
  }
  return out;
}

/** Profile defaults for a men-seeking-men app. */
export function defaultProfile(locationLabel = "", geohash = "") {
  return {
    v: PROFILE_VERSION,
    name: "",
    age: 30,
    locationLabel,
    geohash,
    ageMin: 18,
    ageMax: 99,
    gender: "Man",
    interestedIn: ["Men"],
    heightCm: 0,
    bodyType: "",
    position: "",
    endowment: "",
    relationship: "",
    lookingFor: [],
    hivStatus: "",
    tested: "",
    prep: "",
    condoms: "Sometimes",
    languages: [],
    selfAnswers: [],
    selfRizz: 0,
    selfVibe: 0,
    selfDrip: 0,
    selfScene: 0,
    pronouns: "",
    smoking: "No",
    marijuana: "No",
    drugs: "No",
    alcohol: "Sometimes",
    jobTitle: "",
    interests: [],
    intent: "",
    practiceBody: "",
    practiceMind: "",
    practiceService: "",
    practiceNext: "",
    quiet: "",
    bio: "",
    prompts: [],
    photos: [],
    photoMeta: [],
    verifiedSelfie: false,
    verifiedAt: 0,
    first_published: 0,
    invited_by: "",
    vouched: 0,
    replyRate: 0,
    metCount: 0,
    todayPhotoTs: 0,
    seed: false,
    seedTag: "",
    seedSlug: "",
    testProfile: false,
    paused: false,
    updated_at: 0,
  };
}

export function isLocalPhoto(url) {
  return typeof url === "string" && url.startsWith("data:image/");
}

/** Byte size of the profile as it would be published. */
export function profileBytes(profile) {
  try {
    return new TextEncoder().encode(JSON.stringify(profile)).length;
  } catch {
    return 0;
  }
}

/**
 * Drops local thumbnails until the profile fits, then gives up.
 * Returns { profile, dropped, bytes }.
 */
export function trimForPublish(profile, budget = PUBLISH_BUDGET) {
  const copy = structuredClone(profile);
  const dropped = [];
  while (profileBytes(copy) > budget) {
    let index = -1;
    for (let i = copy.photos.length - 1; i >= 0; i--) {
      if (isLocalPhoto(copy.photos[i])) {
        index = i;
        break;
      }
    }
    if (index < 0) break;
    dropped.push(copy.photos[index]);
    copy.photos.splice(index, 1);
    if (Array.isArray(copy.photoMeta)) copy.photoMeta.splice(index, 1);
  }
  return { profile: copy, dropped, bytes: profileBytes(copy) };
}

/** Small profile sent inside a like; never includes the full photo set. */
export function compactProfileForLike(profile) {
  const copy = {
    ...profile,
    photos: (profile.photos || []).slice(0, 1),
    photoMeta: (profile.photoMeta || []).slice(0, 1),
    prompts: (profile.prompts || []).slice(0, 1),
    bio: String(profile.bio || "").slice(0, 280),
  };
  return copy;
}

/** Normalizes a profile read from a relay, tolerating v1 and junk values. */
export function normalizeProfile(raw) {
  const base = defaultProfile();
  const src = raw && typeof raw === "object" ? raw : {};
  const profile = { ...base };

  for (const key of Object.keys(base)) {
    if (!(key in src)) continue;
    const value = src[key];
    if (Array.isArray(base[key])) {
      if (Array.isArray(value)) profile[key] = value.filter((item) => typeof item === "string").slice(0, 24);
    } else if (typeof base[key] === "number") {
      const n = Number(value);
      if (Number.isFinite(n)) profile[key] = n;
    } else if (typeof base[key] === "boolean") {
      profile[key] = Boolean(value);
    } else if (typeof value === "string") {
      profile[key] = value.slice(0, 2000);
    }
  }

  profile.v = PROFILE_VERSION;
  profile.age = Math.min(99, Math.max(18, Math.round(profile.age || 30)));
  for (const key of ["practiceBody", "practiceMind", "practiceService", "practiceNext"]) {
    profile[key] = String(profile[key] || "").trim().slice(0, PRACTICE_LIMIT);
  }
  if (!INTENT_LABELS[profile.intent]) profile.intent = "";
  profile.selfAnswers = (Array.isArray(src.selfAnswers) ? src.selfAnswers : [])
    .slice(0, SELF_ITEMS.length)
    .map((value) => Math.min(5, Math.max(0, Math.round(Number(value) || 0))));
  const scores = selfScores(profile.selfAnswers);
  for (const key of ["selfRizz", "selfVibe", "selfDrip", "selfScene"]) {
    const axis = key.slice(4).toLowerCase();
    profile[key] = scores[axis];
  }
  profile.quiet = String(profile.quiet || "").trim().slice(0, 20);
  profile.photos = (Array.isArray(src.photos) ? src.photos : []).filter((url) => typeof url === "string").slice(0, MAX_PHOTOS);
  profile.photoMeta = (Array.isArray(src.photoMeta) ? src.photoMeta : [])
    .filter((meta) => meta && typeof meta === "object")
    .slice(0, MAX_PHOTOS)
    .map((meta) => ({
      sha256: String(meta.sha256 || "").slice(0, 64),
      server: String(meta.server || "").slice(0, 300),
      local: Boolean(meta.local),
      w: Number(meta.w) || 0,
      h: Number(meta.h) || 0,
      bytes: Number(meta.bytes) || 0,
    }));
  profile.prompts = (Array.isArray(src.prompts) ? src.prompts : [])
    .filter((prompt) => prompt && typeof prompt === "object" && typeof prompt.a === "string")
    .slice(0, 2)
    .map((prompt) => ({ q: String(prompt.q || "").trim().slice(0, PROMPT_Q_LIMIT), a: prompt.a.slice(0, 200) }));
  return profile;
}

/** Validation errors that block publishing. */
export function validateProfile(profile) {
  const errors = [];
  if (!String(profile.name || "").trim()) errors.push("Add a name.");
  if (!(profile.age >= 18 && profile.age <= 99)) errors.push("Age must be 18 or over.");
  if (!String(profile.locationLabel || "").trim() || !profile.geohash) errors.push("Set a home city.");
  if (!(profile.photos || []).length) errors.push("Add at least one photo.");
  if (String(profile.bio || "").length > 500) errors.push("Keep the bio under 500 characters.");
  if ((profile.lookingFor || []).length === 0) errors.push("Pick at least one thing you are looking for.");
  return errors;
}

window.ChiavabileSchema = {
  PROFILE_VERSION, PUBLISH_BUDGET, MAX_PHOTOS, MAX_LOCAL_PHOTOS,
  LOOKING_FOR, BODY_TYPES, POSITIONS, ENDOWMENT, RELATIONSHIP, HIV_STATUS,
  YES_NO, PREP, TESTED, LANGUAGES, INTENT, INTENT_LABELS, PRACTICE_LIMIT, DEED_IDEAS,
  PROMPT_IDEAS, PROMPT_Q_LIMIT,
  SELF_AXES, SELF_BANDS, SELF_ITEMS, selfBand, selfScores,
  defaultProfile, isLocalPhoto, profileBytes, trimForPublish,
  compactProfileForLike, normalizeProfile, validateProfile,
};
