import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultProfile, normalizeProfile, validateProfile, profileBytes,
  trimForPublish, compactProfileForLike, PUBLISH_BUDGET, MAX_LOCAL_PHOTOS, DEED_IDEAS, PRACTICE_LIMIT,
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
  assert.equal(normalizeProfile({ intent: "service" }).intent, "service");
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

test("deed ideas cover the four themes and fit the field", () => {
  const themes = new Set(DEED_IDEAS.map((idea) => idea.theme));
  assert.deepEqual([...themes].sort(), ["debt", "peace", "records", "wages"]);
  for (const idea of DEED_IDEAS) {
    assert.ok(idea.text.length <= PRACTICE_LIMIT);
    assert.equal(normalizeProfile({ practiceService: idea.text }).practiceService, idea.text);
  }
});

test("likes carry the practice lines", () => {
  const p = { ...defaultProfile("Roma", "sr2y"), practiceService: "Saturday river sweep" };
  assert.equal(compactProfileForLike(p).practiceService, "Saturday river sweep");
});
