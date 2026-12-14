import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultProfile, normalizeProfile, validateProfile, profileBytes,
  trimForPublish, compactProfileForLike, PUBLISH_BUDGET, MAX_LOCAL_PHOTOS, DEED_IDEAS, PRACTICE_LIMIT,
  SELF_ITEMS, selfScores, selfBand,
} from "../../js/schema.js";

test("defaults are men-seeking-men", () => {
  const p = defaultProfile("Roma", "sr2y");
  assert.equal(p.gender, "Man");
  assert.deepEqual(p.interestedIn, ["Men"]);
  assert.equal(p.geohash, "sr2y");
  assert.equal(p.v, 2);
});

test("normalizes junk and keeps known fields", () => {
  const p = normalizeProfile({ name: "x".repeat(100), age: 300, photos: ["https://a/b.jpg", 4], lookingFor: ["Chat", 9] });
  assert.equal(p.age, 99);
  assert.equal(p.name.length, 100);
  assert.deepEqual(p.photos, ["https://a/b.jpg"]);
  assert.deepEqual(p.lookingFor, ["Chat"]);
});

test("validates the required fields", () => {
  const errors = validateProfile(defaultProfile());
  assert.ok(errors.length >= 2);
  const p = { ...defaultProfile("Roma", "sr2y"), name: "A", bio: "x".repeat(120), photos: ["https://a/b.jpg", "https://a/c.jpg", "https://a/d.jpg"], prompts: [{ q: "A", a: "B" }, { q: "C", a: "D" }], lookingFor: ["Chat"] };
  assert.deepEqual(validateProfile(p), []);
});

test("trims local thumbnails over budget and never drops remote URLs", () => {
  const big = "data:image/jpeg;base64," + "A".repeat(30000);
  const p = { ...defaultProfile("Roma", "sr2y"), photos: ["https://a/b.jpg", big, big] };
  assert.ok(profileBytes(p) > PUBLISH_BUDGET);
  const { profile, dropped } = trimForPublish(p);
  assert.ok(profileBytes(profile) <= PUBLISH_BUDGET || dropped.length === 2);
  assert.equal(profile.photos[0], "https://a/b.jpg");
});

test("compact likes carry one photo and no long bio", () => {
  const p = { ...defaultProfile("Roma", "sr2y"), bio: "x".repeat(900), photos: ["a", "b", "c"], photoMeta: [{}, {}, {}] };
  const c = compactProfileForLike(p);
  assert.equal(c.photos.length, 1);
  assert.equal(c.photoMeta.length, 1);
  assert.equal(c.bio.length, 280);
});

test("local photo cap is three", () => {
  assert.equal(MAX_LOCAL_PHOTOS, 3);
});

test("practice lines are trimmed and capped", () => {
  const p = normalizeProfile({ practiceBody: `  ${"x".repeat(120)}  `, practiceService: "River sweep" });
  assert.equal(p.practiceBody.length, 80);
  assert.equal(p.practiceBody, "x".repeat(80));
  assert.equal(p.practiceService, "River sweep");
  assert.equal(p.practiceMind, "");
});

test("intent keeps known values and drops junk", () => {
  assert.equal(normalizeProfile({ intent: "wingman" }).intent, "wingman");
  assert.equal(normalizeProfile({ intent: "fwb" }).intent, "fwb");
  assert.equal(normalizeProfile({ intent: "virtue" }).intent, "");
  assert.equal(defaultProfile().intent, "");
});

test("practice is optional for publishing", () => {
  const p = { ...defaultProfile("Roma", "sr2y"), name: "A", bio: "x".repeat(120), photos: ["https://a/b.jpg", "https://a/c.jpg", "https://a/d.jpg"], prompts: [{ q: "A", a: "B" }, { q: "C", a: "D" }], lookingFor: ["Chat"] };
  assert.deepEqual(validateProfile(p), []);
  p.practiceBody = "Bench twice a week";
  assert.deepEqual(validateProfile(p), []);
});

test("quiet hours are trimmed and optional", () => {
  assert.equal(normalizeProfile({ quiet: "  18-22  " }).quiet, "18-22");
  assert.equal(normalizeProfile({ quiet: "x".repeat(40) }).quiet.length, 20);
  assert.equal(defaultProfile().quiet, "");
  const p = { ...defaultProfile("Roma", "sr2y"), name: "A", bio: "x".repeat(120), photos: ["https://a/b.jpg", "https://a/c.jpg", "https://a/d.jpg"], prompts: [{ q: "A", a: "B" }, { q: "C", a: "D" }], lookingFor: ["Chat"] };
  assert.deepEqual(validateProfile(p), []);
});

test("deed ideas cover the three themes, labelled as text projects, and fit the field", () => {
  const themes = new Set(DEED_IDEAS.map((idea) => idea.theme));
  assert.deepEqual([...themes].sort(), ["flourishing", "peace", "transparency"]);
  for (const idea of DEED_IDEAS) {
    assert.equal(idea.type, "Text project");
    assert.ok(idea.text.length <= PRACTICE_LIMIT);
    assert.equal(normalizeProfile({ practiceService: idea.text }).practiceService, idea.text);
  }
});

test("likes carry the practice lines", () => {
  const p = { ...defaultProfile("Roma", "sr2y"), practiceService: "Saturday river sweep" };
  assert.equal(compactProfileForLike(p).practiceService, "Saturday river sweep");
});

test("the scale has sixteen items, four per axis, one reverse each", () => {
  assert.equal(SELF_ITEMS.length, 16);
  for (const axis of ["rizz", "vibe", "drip", "scene"]) {
    const items = SELF_ITEMS.filter((item) => item.axis === axis);
    assert.equal(items.length, 4);
    assert.equal(items.filter((item) => item.reverse).length, 1);
  }
});

test("scores reverse the keyed item and ignore half-answered axes", () => {
  const all = Array(16).fill(3);
  assert.deepEqual(selfScores(all), { rizz: 3, vibe: 3, drip: 3, scene: 3 });
  const flat = Array(16).fill(3);
  flat[3] = 5;
  assert.equal(selfScores(flat).rizz, 2.5);
  const partial = Array(16).fill(3);
  partial[0] = 0;
  assert.equal(selfScores(partial).rizz, 0);
});

test("bands split low, mid and high", () => {
  assert.equal(selfBand(0), "");
  assert.equal(selfBand(1.2), "low");
  assert.equal(selfBand(3), "mid");
  assert.equal(selfBand(4.2), "high");
});

test("normalize keeps answers and recomputes scores, dropping tribes", () => {
  const p = normalizeProfile({ selfAnswers: [5, 4, 4, 1, 3, 3, 3, 3, 3, 3, 3, 3, 5, 5, 5, 1], tribes: ["Bear"] });
  assert.equal(p.selfAnswers.length, 16);
  assert.equal(p.selfRizz, 4.5);
  assert.equal(p.selfScene, 5);
  assert.equal(p.selfVibe, 3);
  assert.equal("tribes" in p, false);
});
