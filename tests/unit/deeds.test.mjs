import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyDeed, normalizeDeed, validateDeed, canHost, deedAtag, parseAtag,
  deedState, isVisible, attendeeSet, seatsLeft, needsHands, initialOf,
  buildDeedTemplate, buildRsvpTemplate, buildDoneTemplate, parseDeed, parseRsvp, parseDone,
  LIMIT,
} from "../../js/deeds.js";

const NOW = 1_800_000_000;

function deed(overrides = {}) {
  return {
    ...emptyDeed("Manhattan", "dr5r"),
    title: "River sweep",
    beneficiary: "Riverkeeper",
    task: "Bag the east bank between 96th and 100th",
    place: "East river bank, 96th St",
    geohash: "dr5r",
    start: NOW + 86400,
    ...overrides,
  };
}

const rsvp = (pubkey, state = "in", created_at = NOW) => ({ atag: deedAtag("h".repeat(64), "abc"), pubkey, state, created_at });

test("a complete deed validates", () => {
  assert.deepEqual(validateDeed(deed(), NOW), []);
});

test("validation names each missing part", () => {
  const errors = validateDeed(emptyDeed(), NOW);
  assert.ok(errors.some((line) => /name the job/i.test(line)));
  assert.ok(errors.some((line) => /who asked/i.test(line)));
  assert.ok(errors.some((line) => /gets finished/i.test(line)));
  assert.ok(errors.some((line) => /name the place/i.test(line)));
});

test("time box and seat range are enforced", () => {
  assert.ok(validateDeed(deed({ minutes: 30 }), NOW).some((line) => /60 to 180/.test(line)));
  assert.ok(validateDeed(deed({ minutes: 240 }), NOW).some((line) => /60 to 180/.test(line)));
  assert.ok(validateDeed(deed({ seats: 1 }), NOW).some((line) => /two to eight/.test(line)));
  assert.ok(validateDeed(deed({ seats: 9 }), NOW).some((line) => /two to eight/.test(line)));
});

test("a start inside the hour or past two months is refused", () => {
  assert.ok(validateDeed(deed({ start: NOW + 600 }), NOW).some((line) => /an hour from now/.test(line)));
  assert.ok(validateDeed(deed({ start: NOW + 61 * 86400 }), NOW).some((line) => /two months/.test(line)));
});

test("normalization trims, caps and clamps", () => {
  const d = normalizeDeed({ title: `  ${"x".repeat(120)}  `, seats: 99, minutes: 5, theme: "music", extra: 1 });
  assert.equal(d.title.length, 60);
  assert.equal(d.seats, 8);
  assert.equal(d.minutes, 60);
  assert.equal(d.theme, "");
  assert.equal(d.extra, undefined);
});

test("hosting needs verification or two vouches", () => {
  assert.equal(canHost({}).ok, false);
  assert.equal(canHost({ vouched: 2 }).ok, true);
  assert.equal(canHost({ verifiedSelfie: true }).ok, true);
});

test("an untried host is capped at two open deeds, a proven one at four", () => {
  assert.equal(canHost({ verifiedSelfie: true }, 2, 0).ok, false);
  assert.equal(canHost({ verifiedSelfie: true }, 3, 1).ok, true);
  assert.equal(canHost({ verifiedSelfie: true }, 4, 1).ok, false);
});

test("atags round-trip", () => {
  const atag = deedAtag("a".repeat(64), "slug1");
  assert.equal(atag, `30084:${"a".repeat(64)}:slug1`);
  assert.deepEqual(parseAtag(atag), { host: "a".repeat(64), slug: "slug1" });
  assert.equal(parseAtag("30085:a:b"), null);
});

test("state moves open, soon, live, past", () => {
  assert.equal(deedState(deed({ start: NOW + 3 * 86400 }), NOW), "open");
  assert.equal(deedState(deed({ start: NOW + 3600 }), NOW), "soon");
  assert.equal(deedState(deed({ start: NOW - 60 }), NOW), "live");
  assert.equal(deedState(deed({ start: NOW - LIMIT.hideAfter }), NOW), "past");
});

test("a deed hides three hours after the start", () => {
  assert.equal(isVisible(deed({ start: NOW - LIMIT.hideAfter + 1 }), NOW), true);
  assert.equal(isVisible(deed({ start: NOW - LIMIT.hideAfter }), NOW), false);
});

test("the latest RSVP per man wins and out frees the seat", () => {
  const set = attendeeSet([rsvp("a"), rsvp("b"), { ...rsvp("a", "out"), created_at: NOW + 5 }]);
  assert.deepEqual([...set], ["b"]);
});

test("seat math floors at zero", () => {
  const d = deed({ seats: 2 });
  assert.equal(seatsLeft(d, []), 2);
  assert.equal(seatsLeft(d, [rsvp("a"), rsvp("b")]), 0);
  assert.equal(seatsLeft(d, [rsvp("a"), rsvp("b"), rsvp("c")]), 0);
});

test("under two hands inside a day calls for help", () => {
  const soon = deed({ start: NOW + 7200 });
  assert.equal(needsHands(soon, [], NOW), true);
  assert.equal(needsHands(soon, [rsvp("a")], NOW), true);
  assert.equal(needsHands(soon, [rsvp("a"), rsvp("b")], NOW), false);
  assert.equal(needsHands(deed({ start: NOW + 3 * 86400 }), [], NOW), false);
});

test("initials are a single safe letter", () => {
  assert.equal(initialOf("marco"), "M");
  assert.equal(initialOf("  Ray"), "R");
  assert.equal(initialOf(""), "?");
});

test("built deed events carry address, cell, expiration and theme", () => {
  const template = buildDeedTemplate({ ...deed(), slug: "abc" }, "dr5rxyz");
  assert.equal(template.kind, 30084);
  const tags = Object.fromEntries(template.tags.map((tag) => [tag[0], tag[1]]));
  assert.equal(tags.d, "abc");
  assert.equal(template.tags.find((tag) => tag[0] === "g")[1], "dr5r");
  assert.ok(template.tags.some((tag) => tag[0] === "g" && tag[1] === "dr5"));
  assert.equal(tags.expiration, String(NOW + 86400 + LIMIT.hideAfter));
  assert.ok(template.tags.some((tag) => tag[0] === "t" && tag[1] === "chiavabile-deed"));
  const parsed = parseDeed({ kind: 30084, pubkey: "h".repeat(64), created_at: NOW, tags: template.tags, content: template.content });
  assert.equal(parsed.slug, "abc");
  assert.equal(parsed.title, "River sweep");
});

test("rsvp and done events point back at the deed", () => {
  const d = { ...deed(), host: "h".repeat(64), slug: "abc" };
  const rsvpEvent = buildRsvpTemplate(d, "abc", "in");
  assert.deepEqual(rsvpEvent.tags.find((tag) => tag[0] === "a"), ["a", deedAtag("h".repeat(64), "abc")]);
  assert.equal(parseRsvp({ kind: 30085, pubkey: "a".repeat(64), created_at: NOW, tags: rsvpEvent.tags, content: rsvpEvent.content }).state, "in");

  const doneEvent = buildDoneTemplate(d, "abc", "Bags filled and weighed", "f".repeat(64));
  assert.equal(parseDone({ kind: 30086, pubkey: "h".repeat(64), created_at: NOW, tags: doneEvent.tags, content: doneEvent.content }).line, "Bags filled and weighed");
});

test("parsers reject junk", () => {
  assert.equal(parseDeed({ kind: 30078, content: "{}" }), null);
  assert.equal(parseDeed({ kind: 30084, pubkey: "h", tags: [], content: "not json" }), null);
  assert.equal(parseRsvp({ kind: 30085, pubkey: "a", tags: [], content: "{}" }), null);
  assert.equal(parseDone({ kind: 30086, pubkey: "a", tags: [], content: "{}" }), null);
});
