import { test } from "node:test";
import assert from "node:assert/strict";
import { access, stat } from "node:fs/promises";
import { HERO, CHAPTERS } from "../../js/home-artworks.js";

const ROOT = new URL("../../", import.meta.url).pathname;
const works = [HERO, ...CHAPTERS.flatMap((chapter) => chapter.works)];

test("every home plate has both widths on disk", async () => {
  for (const work of works) {
    for (const width of [600, 1200]) {
      const path = `${ROOT}img/art/${work.file}-${width}.jpg`;
      await access(path);
      assert.ok((await stat(path)).size > 5000, `${work.file}-${width} looks empty`);
    }
  }
});

test("every plate carries a credit and useful alt text", () => {
  for (const work of works) {
    for (const field of ["artist", "title", "year", "collection", "file", "alt"]) {
      assert.ok(String(work[field] || "").trim(), `${work.file} is missing ${field}`);
    }
    assert.ok(work.alt.length >= 20, `${work.file} alt is too short`);
  }
});

test("chapters have copy and unique files", () => {
  assert.equal(CHAPTERS.length, 5);
  const seen = new Set();
  for (const chapter of CHAPTERS) {
    assert.ok(chapter.title && chapter.lede && chapter.note, `${chapter.id} lacks copy`);
    assert.ok(chapter.works.length >= 4, `${chapter.id} is too thin`);
    for (const work of chapter.works) {
      assert.ok(!seen.has(work.file), `duplicate plate ${work.file}`);
      seen.add(work.file);
    }
  }
});
