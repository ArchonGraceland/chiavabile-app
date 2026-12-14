import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyPost, normalizeImages, validatePost, buildPostTemplate, parsePost,
  buildReactionTemplate, parseReaction, TEXT_LIMIT, MAX_IMAGES, THEMES,
} from "../../js/progress.js";

const NOW = 1_800_000_000;
const image = { url: "https://blossom.example/abc.jpg", alt: "At the rack", w: 1200, h: 1600 };

function post(overrides = {}) {
  return { ...emptyPost(), axis: "body", text: "Week six.", images: [image], ...overrides };
}

test("a complete post validates", () => {
  assert.deepEqual(validatePost(post(), NOW, []), []);
});

test("axis, text and photo are required", () => {
  const errors = validatePost(emptyPost(), NOW, []);
  assert.ok(errors.some((line) => /body, mind or service/.test(line)));
  assert.ok(errors.some((line) => /what changed/i.test(line)));
  assert.ok(errors.some((line) => /add a photo/i.test(line)));
});

test("a service post needs a beneficiary and a direction", () => {
  assert.ok(validatePost(post({ axis: "service" }), NOW, []).some((line) => /better off/i.test(line)));
  assert.ok(validatePost(post({ axis: "service", beneficiary: "The tenants" }), NOW, []).some((line) => /direction/i.test(line)));
  assert.deepEqual(validatePost(post({ axis: "service", beneficiary: "The tenants", theme: "peace" }), NOW, []), []);
});

test("themes carry text-project samples and their own tag", () => {
  assert.deepEqual(THEMES.map((theme) => theme.key), ["peace", "flourishing", "transparency"]);
  for (const theme of THEMES) {
    assert.ok(theme.hint);
    assert.ok(theme.projects.length >= 2);
    for (const project of theme.projects) assert.equal(project.type, "Text project");
  }
  const template = buildPostTemplate(post({ axis: "service", theme: "transparency", beneficiary: "The block" }), "dr5r");
  assert.ok(template.tags.some((tag) => tag.join(" ") === "t theme-transparency"));
  assert.equal(parsePost({ kind: 20, id: "i", pubkey: "p", created_at: 1, content: "x", tags: template.tags }).theme, "transparency");
});

test("one post a day", () => {
  assert.ok(validatePost(post(), NOW, ["2027-01-15"]).some((line) => /one post a day/i.test(line)));
  assert.deepEqual(validatePost(post(), NOW, ["2027-01-14"]), []);
});

test("text is capped", () => {
  assert.ok(validatePost(post({ text: "x".repeat(TEXT_LIMIT + 1) }), NOW, []).some((line) => /under/.test(line)));
});

test("images cap at three and require a url", () => {
  const list = normalizeImages([image, image, image, { url: "" }, image]);
  assert.equal(list.length, MAX_IMAGES);
  assert.equal(list[0].alt, "At the rack");
});

test("a built event carries feed, axis, cell and imeta", () => {
  const template = buildPostTemplate(post({ axis: "service", theme: "peace", beneficiary: "The tenants" }), "dr5rxyz");
  assert.equal(template.kind, 20);
  const flat = template.tags.map((tag) => tag.join(" "));
  assert.ok(flat.includes("t chiavabile-progress"));
  assert.ok(flat.includes("t axis-service"));
  assert.ok(flat.includes("g dr5r"));
  assert.ok(flat.includes("t theme-peace"));
  assert.ok(flat.includes("beneficiary The tenants"));
  const imeta = template.tags.find((tag) => tag[0] === "imeta");
  assert.deepEqual(imeta.slice(0, 4), ["imeta", `url ${image.url}`, "m image/jpeg", "dim 1200x1600"]);
  assert.ok(imeta.includes("alt At the rack"));
});

test("parse round-trips a built event", () => {
  const template = buildPostTemplate(post({ seed: true }), "dr5r");
  const parsed = parsePost({ kind: 20, id: "e1", pubkey: "a".repeat(64), created_at: NOW, tags: template.tags, content: template.content });
  assert.equal(parsed.axis, "body");
  assert.equal(parsed.text, "Week six.");
  assert.equal(parsed.images[0].url, image.url);
  assert.equal(parsed.geohash, "dr5r");
  assert.equal(parsed.seed, true);
  assert.equal(parsed.theme, "");
  assert.equal(parsed.beneficiary, "");
});

test("parse rejects unknown axes and missing images", () => {
  assert.equal(parsePost({ kind: 20, tags: [["t", "axis-legs"]], content: "x" }), null);
  const parsed = parsePost({ kind: 20, id: "e", pubkey: "a", tags: [["t", "axis-body"]], content: "x" });
  assert.deepEqual(parsed.images, []);
});

test("reactions are positive and point at the post", () => {
  const template = buildReactionTemplate({ id: "e1", pubkey: "b".repeat(64) });
  assert.equal(template.kind, 7);
  assert.equal(template.content, "+");
  assert.deepEqual(template.tags[0], ["e", "e1"]);
  const parsed = parseReaction({ kind: 7, pubkey: "c", tags: template.tags, content: "-" });
  assert.equal(parsed.positive, false);
  assert.equal(parsed.postId, "e1");
});

test("data URL thumbnails survive parsing", () => {
  const template = buildPostTemplate(post({ images: [{ url: "data:image/jpeg;base64,AAAA", alt: "", w: 0, h: 0 }] }), "dr5r");
  const parsed = parsePost({ kind: 20, id: "e", pubkey: "a", tags: template.tags, content: "x" });
  assert.equal(parsed.images[0].url, "data:image/jpeg;base64,AAAA");
});
