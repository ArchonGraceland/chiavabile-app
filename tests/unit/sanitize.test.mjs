import test from "node:test";
import assert from "node:assert/strict";
import { esc, jsArg, safeImageUrl, safeNpub, int } from "../../js/sanitize.js";

test("escapes markup and quotes", () => {
  assert.equal(esc(`<img src=x onerror="alert('x')">`), "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;");
  assert.equal(esc(undefined), "");
});

test("escapes inline handler arguments", () => {
  assert.equal(jsArg("O'Neill"), "O\\'Neill");
  assert.equal(jsArg(`<x>`), "&lt;x&gt;");
});

test("accepts https and image data URLs only", () => {
  assert.equal(safeImageUrl("https://blossom.primal.net/a.jpg"), "https://blossom.primal.net/a.jpg");
  assert.equal(safeImageUrl("data:image/jpeg;base64,AAAA"), "data:image/jpeg;base64,AAAA");
  assert.equal(safeImageUrl("javascript:alert(1)"), "");
  assert.equal(safeImageUrl("http://example.com/a.jpg"), "");
  assert.equal(safeImageUrl("data:text/html;base64,AAAA"), "");
});

test("accepts an npub shape", () => {
  assert.match(safeNpub("npub1" + "q".repeat(58)), /^npub1/);
  assert.equal(safeNpub("nsec1abc"), "");
});

test("bounds integers", () => {
  assert.equal(int("999", 18, 99, 30), 99);
  assert.equal(int("abc", 18, 99, 30), 30);
  assert.equal(int("42", 18, 99, 30), 42);
});
