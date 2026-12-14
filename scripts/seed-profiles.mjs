/**
 * Publish seed profiles to the public relays.
 *
 *   node scripts/seed-profiles.mjs
 *
 * Pass --deeds-only to re-date and republish the two example deeds without
 * touching the profiles.
 *
 * Keys are written to seed/keys.json so the profiles can be updated later.
 * Photos come from seed/photos/<slug>.jpg and are uploaded to the public
 * Blossom servers. Remove a slug from the list or delete its key to stop
 * updating it.
 */

import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import * as NT from "../media-server/node_modules/nostr-tools/lib/esm/index.js";

const RELAYS = ["wss://relay.primal.net", "wss://nos.lol", "wss://nostr.mom"];
const SERVERS = ["https://blossom.primal.net", "https://blossom.nostr.build"];
const ROOT = new URL("..", import.meta.url).pathname;
const KEYS = join(ROOT, "seed/keys.json");
const MANIFEST = join(ROOT, "seed/manifest.json");
const SEED_TAG = "chiavabile-seed";
const now = () => Math.floor(Date.now() / 1000);
const toHex = (bytes) => Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => Uint8Array.from(hex.match(/../g).map((pair) => parseInt(pair, 16)));

const PEOPLE = [
  { slug: "01", name: "Marco", age: 34, city: "Manhattan", gh: "dr5r", body: "Toned", position: "Versatile", height: 181, looking: ["Chat", "Dates"], tribes: ["Jock", "Clean-cut"], bio: "Architetto, mani curate, disco il sabato. Cerco qualcuno con cui perdere il pomeriggio." },
  { slug: "02", name: "Luca", age: 27, city: "Brooklyn", gh: "dr5r", body: "Slim", position: "Bottom", height: 174, looking: ["Fun now", "Friends"], tribes: ["Twink"], bio: "Studio giurisprudenza e faccio troppi caffè. Scrivimi senza formalità." },
  { slug: "03", name: "Paolo", age: 41, city: "Queens", gh: "dr5r", body: "Average", position: "Top", height: 178, looking: ["Dates", "Long-term"], tribes: ["Daddy"], bio: "Insegnante, cucino bene, parlo poco di mattina. Cerco qualcosa di vero." },
  { slug: "04", name: "Davide", age: 36, city: "Bronx", gh: "dr5r", body: "Muscular", position: "Vers top", height: 185, looking: ["Chat", "Fun now"], tribes: ["Muscle"], bio: "Palestra alle sette, lavoro alle nove. Il resto si vede." },
  { slug: "05", name: "Andrea", age: 29, city: "Staten Island", gh: "dr5r", body: "Slim", position: "Versatile", height: 176, looking: ["Chat", "Dates"], tribes: ["Geek"], bio: "Leggo, programmo, esco poco ma bene. Cerco compagnia intelligente." },
  { slug: "06", name: "Stefano", age: 38, city: "Manhattan", gh: "dr5r", body: "Stocky", position: "Top", height: 180, looking: ["Fun now", "Friends"], tribes: ["Bear"], bio: "Designer. Barba curata, risata facile. Aperitivo e poi si vede." },
  { slug: "07", name: "Matteo", age: 25, city: "Brooklyn", gh: "dr5r", body: "Toned", position: "Bottom", height: 172, looking: ["Chat", "Dates", "Friends"], tribes: ["Twink", "Alt"], bio: "Fotografo, perdo tempo nei mercatini. Caffè e camminata, senza fretta." },
  { slug: "08", name: "Giulio", age: 47, city: "Queens", gh: "dr5r", body: "Average", position: "Versatile", height: 177, looking: ["Dates", "Long-term"], tribes: ["Daddy", "Geek"], bio: "Libraio. Ho una casa piena di dischi e poche pretese." },
  { slug: "09", name: "Riccardo", age: 33, city: "Bronx", gh: "dr5r", body: "Muscular", position: "Vers bottom", height: 183, looking: ["Fun now", "Chat"], tribes: ["Jock"], bio: "Cucino per gli amici, corro per me. Scrivimi cosa ti va." },
  { slug: "10", name: "Tommaso", age: 30, city: "Staten Island", gh: "dr5r", body: "Slim", position: "Versatile", height: 175, looking: ["Chat", "Dates"], tribes: ["Clean-cut"], bio: "Guida turistica per scelta, fiorentino per nascita. Ti faccio vedere la città vera." },
  { slug: "11", name: "Alessio", age: 44, city: "Manhattan", gh: "dr5r", body: "Stocky", position: "Top", height: 179, looking: ["Fun now", "Friends"], tribes: ["Bear"], bio: "Cuoco. Parlo forte, abbraccio forte. Il mare a due passi." },
  { slug: "12", name: "Fabio", age: 28, city: "Brooklyn", gh: "dr5r", body: "Toned", position: "Vers top", height: 182, looking: ["Chat", "Dates", "Fun now"], tribes: ["Jock", "Alt"], bio: "Allenatore. Caffè al banco, pranzo tardi, notte lunga." },
  { slug: "13", name: "Enrico", age: 39, city: "Queens", gh: "dr5r", body: "Average", position: "Versatile", height: 176, looking: ["Dates"], tribes: ["Geek"], bio: "Ingegnere, bici, montagna quando posso. Cerco qualcuno tranquillo." },
  { slug: "14", name: "Salvo", age: 26, city: "Bronx", gh: "dr5r", body: "Slim", position: "Bottom", height: 170, looking: ["Chat", "Friends"], tribes: ["Twink"], bio: "Studente, mare ogni giorno, famiglia rumorosa. Scrivimi." },
  { slug: "15", name: "Pietro", age: 52, city: "Staten Island", gh: "dr5r", body: "Average", position: "Vers top", height: 180, looking: ["Dates", "Long-term"], tribes: ["Daddy", "Clean-cut"], bio: "Italiano a New York da vent'anni. Vino naturale, mostre, domeniche lente." },
  { slug: "16", name: "Nico", age: 31, city: "Manhattan", gh: "dr5r", body: "Toned", position: "Versatile", height: 178, looking: ["Fun now", "Friends", "Chat"], tribes: ["Alt", "Muscle"], bio: "Tecnico audio, set techno, dormo poco. New York è casa da tre anni." },
  { slug: "17", name: "Chris", age: 33, city: "Brooklyn", gh: "dr5r", body: "Toned", position: "Vers top", height: 180, looking: ["Chat", "Dates", "Fun now"], tribes: ["Jock", "Clean-cut"], bio: "Brooklyn, bici e caffè. Cerco qualcuno sveglio con cui perdere la sera." },
  { slug: "18", name: "Rafa", age: 28, city: "Queens", gh: "dr5r", body: "Slim", position: "Versatile", height: 173, looking: ["Chat", "Friends"], tribes: ["Twink", "Alt"], bio: "Queens. Musica alta, cucina bassa. Scrivimi in italiano o inglese." },
  { slug: "19", name: "Jon", age: 42, city: "Bronx", gh: "dr5r", body: "Average", position: "Top", height: 181, looking: ["Dates", "Long-term"], tribes: ["Daddy"], bio: "Editing di notte, diner alle due. Poche storie, buone." },
  { slug: "20", name: "Malik", age: 36, city: "Staten Island", gh: "dr5r", body: "Muscular", position: "Versatile", height: 185, looking: ["Fun now", "Chat"], tribes: ["Jock", "Muscle"], bio: "Harlem. Palestra, soul, domeniche sul divano. Niente giri di parole." },
  { slug: "21", name: "Theo", age: 25, city: "Manhattan", gh: "dr5r", body: "Slim", position: "Bottom", height: 171, looking: ["Chat", "Dates", "Friends"], tribes: ["Twink"], bio: "Bleached hair, pessimo senso dell'orientamento. Ti faccio ridere." },
  { slug: "22", name: "Frank", age: 49, city: "Brooklyn", gh: "dr5r", body: "Average", position: "Vers top", height: 178, looking: ["Dates"], tribes: ["Daddy", "Geek"], bio: "Insegnante, parco, libri usati. Cerco calma e complicità." },
  { slug: "23", name: "Ray", age: 52, city: "Queens", gh: "dr5r", body: "Bear", position: "Vers top", height: 183, job: "Bar owner", looking: ["Chat", "Dates", "Fun now"], tribes: ["Bear", "Muscle", "Daddy"], interests: ["Barbecue", "Woodworking", "Bears", "Cigar nights", "Sunday roasts", "Live music", "Dive bars", "Dogs"], photos: ["23.jpg", "23b.jpg"], verified: true, vouched: 3, metCount: 2, replyRate: 92, prompts: [{ q: "A perfect Sunday", a: "Slow smoker, cold beer, the game on, and someone worth talking to." }, { q: "You should message me if", a: "You like beards, brisket, and a man who fixes things." }], bio: "Brooklyn born, bar on Fifth. Shaved head, full beard, serious Sunday gravy. I want a man who can hold a conversation and a stare." },
  { slug: "24", name: "Michael", age: 49, city: "Bronx", gh: "dr5r", body: "Muscular", position: "Versatile", height: 180, job: "Bookbinder", looking: ["Chat", "Dates", "Long-term"], tribes: ["Bear", "Muscle", "Clean-cut"], interests: ["Books", "Gym", "Vinyl", "Coffee", "Museums", "Hiking", "Dogs", "Cooking"], photos: ["24.jpg", "24b.jpg"], verified: true, vouched: 4, metCount: 1, replyRate: 88, prompts: [{ q: "A perfect Sunday", a: "Long walk, a used-book stall, lunch that runs into the evening." }, { q: "The way to my heart", a: "Bring me a paperback you loved and tell me why." }], bio: "Bookbinder in the East Village, gym before work, bookshops after. Hairy chest, soft spot for old paperbacks and long dinners. Say something with a little thought in it." },
  { slug: "25", name: "Rico", age: 47, city: "Staten Island", gh: "dr5r", body: "Stocky", position: "Top", height: 180, job: "Chef", looking: ["Chat", "Dates", "Fun now"], tribes: ["Bear", "Daddy", "Leather"], interests: ["Cooking", "Salsa", "Baseball", "Beach days", "Cigars", "Family", "Motown", "Travel"], photos: ["25.jpg", "25b.jpg"], verified: true, vouched: 3, metCount: 3, replyRate: 90, prompts: [{ q: "A perfect Sunday", a: "Market in the morning, sauce on by noon, family around the table." }, { q: "You should message me if", a: "You can laugh at yourself and eat with your hands." }], bio: "Chef in Astoria, moustache since forever. I cook for a crowd, dance salsa badly, and take the Mets seriously. Feed me a good line and I'll feed you dinner." },
];

async function loadKeys() {
  try {
    return JSON.parse(await readFile(KEYS, "utf8"));
  } catch {
    return {};
  }
}

async function upload(buffer, secretKey) {
  const sha = createHash("sha256").update(buffer).digest("hex");
  const auth = NT.finalizeEvent({
    kind: 24242,
    created_at: now(),
    tags: [["t", "upload"], ["x", sha], ["size", String(buffer.length)], ["expiration", String(now() + 3600)]],
    content: "chiavabile seed",
  }, secretKey);

  const header = "Nostr " + Buffer.from(JSON.stringify(auth)).toString("base64");
  for (const server of SERVERS) {
    try {
      const res = await fetch(`${server}/upload`, {
        method: "PUT",
        headers: { Authorization: header, "Content-Type": "image/jpeg" },
        body: buffer,
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (data.url) return data.url;
    } catch {}
  }
  return "";
}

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

const DEEDS_ONLY = process.argv.includes("--deeds-only");
const keys = await loadKeys();
const summary = [];

for (const person of (DEEDS_ONLY ? [] : PEOPLE)) {
  const secretKey = keys[person.slug] ? fromHex(keys[person.slug]) : NT.generateSecretKey();
  keys[person.slug] = toHex(secretKey);
  const pubkey = NT.getPublicKey(secretKey);

  const files = person.photos || [`${person.slug}.jpg`];
  const urls = [];
  const metas = [];
  for (const file of files) {
    const image = await readFile(join(ROOT, "seed/photos", file));
    const url = await upload(image, secretKey);
    if (!url) {
      console.error(`${person.name}: upload failed for ${file}`);
      continue;
    }
    urls.push(url);
    metas.push({ sha256: createHash("sha256").update(image).digest("hex"), server: new URL(url).origin, local: false, w: 864, h: 1152, bytes: image.length });
  }
  if (!urls.length) {
    console.error(`${person.name}: no photo uploaded`);
    continue;
  }

  const profile = {
    v: 2,
    name: person.name,
    age: person.age,
    locationLabel: person.city,
    geohash: person.gh,
    ageMin: Math.max(18, person.age - 8),
    ageMax: person.age + 8,
    gender: "Man",
    interestedIn: ["Men"],
    heightCm: person.height,
    bodyType: person.body,
    position: person.position,
    endowment: "",
    relationship: "",
    lookingFor: person.looking,
    hivStatus: "Negative",
    tested: "1-3 months ago",
    prep: "Not on PrEP",
    condoms: "Sometimes",
    languages: ["Italian", "English"],
    tribes: person.tribes,
    pronouns: "",
    smoking: "No",
    marijuana: "Sometimes",
    drugs: "No",
    alcohol: "Sometimes",
    jobTitle: person.job || "",
    interests: person.interests || [],
    bio: person.bio,
    prompts: person.prompts || [{ q: "A perfect Sunday", a: "Late lunch, a long walk, no phone." }],
    photos: urls,
    photoMeta: metas,
    verifiedSelfie: person.verified !== false,
    verifiedAt: person.verified !== false ? now() : 0,
    todayPhotoTs: person.verified !== false ? now() : 0,
    vouched: person.vouched || 3,
    metCount: person.metCount || 0,
    replyRate: person.replyRate || 80,
    seed: true,
    seedTag: SEED_TAG,
    seedSlug: person.slug,
    testProfile: true,
    paused: false,
    updated_at: now(),
  };

  const event = NT.finalizeEvent({
    kind: 30078,
    created_at: now(),
    tags: [
      ["d", "opendate-v1-profile"],
      ["g", person.gh],
      ["g", person.gh.slice(0, 3)],
      ["expiration", String(now() + 30 * 86400)],
      ["t", "chiavabile"],
      ["t", SEED_TAG],
    ],
    content: JSON.stringify(profile),
  }, secretKey);

  const acks = await publish(event);
  summary.push({ slug: person.slug, name: person.name, city: person.city, pubkey, eventId: event.id, acks });
  console.log(`${person.name} (${person.city}) ${acks}/${RELAYS.length} relays`);
  await new Promise((r) => setTimeout(r, 400));
}

/**
 * Two example deeds make an empty board legible. They carry the seed tag so
 * every region sees them, and they are re-dated on each run.
 */
const DEEDS = [
  {
    host: "23", slug: "bottle-run", rsvp: "25", dayOffset: 1, hour: 11, theme: "wages",
    title: "Bottle and glass run", beneficiary: "Fifth Street neighbours",
    task: "Clear the back room, sort the returnables and stack the crates",
    place: "Fifth Ave, Park Slope", minutes: 120, seats: 4,
    tools: "Gloves are behind the bar", role: "I open the yard and take the deposit",
  },
  {
    host: "24", slug: "book-sort", rsvp: "12", dayOffset: 2, hour: 15, theme: "records",
    title: "Second-hand book sort", beneficiary: "East Village library sale",
    task: "Sort three boxes of donations by subject and box the unsellable",
    place: "East Village, 9th St", minutes: 90, seats: 3,
    tools: "Boxes and tape are already there", role: "I label the shelves and read the odd ones out loud",
  },
];

function nextSlot(dayOffset, hour) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, 0, 0, 0);
  return Math.floor(date.getTime() / 1000);
}

const deedSummary = [];
for (const item of DEEDS) {
  const hostKey = keys[item.host];
  const rsvpKey = keys[item.rsvp];
  if (!hostKey || !rsvpKey) {
    console.error(`deed ${item.slug}: host or rsvp key missing`);
    continue;
  }
  const hostSecret = fromHex(hostKey);
  const start = nextSlot(item.dayOffset, item.hour);
  const deed = {
    v: 1, title: item.title, beneficiary: item.beneficiary, task: item.task,
    place: item.place, geohash: "dr5r", start, minutes: item.minutes,
    seats: item.seats, tools: item.tools, role: item.role, theme: item.theme,
  };
  const atag = `30084:${NT.getPublicKey(hostSecret)}:${item.slug}`;
  const event = NT.finalizeEvent({
    kind: 30084,
    created_at: now(),
    tags: [
      ["d", item.slug],
      ["g", "dr5r"],
      ["g", "dr5"],
      ["t", "chiavabile-deed"],
      ["t", "chiavabile-deed-seed"],
      ["t", `theme-${item.theme}`],
      ["expiration", String(start + 3 * 3600)],
    ],
    content: JSON.stringify(deed),
  }, hostSecret);
  const acks = await publish(event);
  const rsvp = NT.finalizeEvent({
    kind: 30085,
    created_at: now(),
    tags: [
      ["d", `${NT.getPublicKey(hostSecret).slice(0, 8)}:${item.slug}`],
      ["a", atag],
      ["p", NT.getPublicKey(hostSecret)],
      ["g", "dr5r"],
      ["expiration", String(start + 3 * 3600)],
    ],
    content: JSON.stringify({ v: 1, state: "in" }),
  }, fromHex(rsvpKey));
  await publish(rsvp);
  deedSummary.push({ slug: item.slug, eventId: event.id, start, acks });
  console.log(`deed ${item.slug} ${acks}/${RELAYS.length} relays`);
  await new Promise((r) => setTimeout(r, 400));
}

let previous = {};
try { previous = JSON.parse(await readFile(MANIFEST, "utf8")); } catch {}
const manifest = {
  tag: SEED_TAG,
  updatedAt: now(),
  profiles: (summary.length ? summary : previous.profiles || []).map((entry) => ({
    ...entry,
    firstSeenAt: previous.profiles?.find((p) => p.slug === entry.slug)?.firstSeenAt || now(),
    deletedAt: 0,
  })),
  deeds: deedSummary.length ? deedSummary : previous.deeds || [],
};
await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
await writeFile(KEYS, JSON.stringify(keys, null, 2) + "\n");
console.log(`\n${summary.length} profiles published. Keys at seed/keys.json, manifest at seed/manifest.json`);
