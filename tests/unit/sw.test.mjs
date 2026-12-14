import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("service worker parses", () => {
  const source = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "sw.js" }));
});

test("service worker is versioned per build", () => {
  const source = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
  assert.match(source, /__BUILD__/);
});

test("module imports carry the build stamp", () => {
  const app = readFileSync(new URL("../../js/app.js", import.meta.url), "utf8");
  for (const [, spec] of app.matchAll(/^import .* from "(\.[^"]+)";$/gm)) {
    assert.match(spec, /\?v=__BUILD__$/, `${spec} is unversioned`);
  }
});

test("every local script tag is versioned", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  for (const [tag, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
    if (!/^https?:/.test(src)) assert.match(tag, /\?v=__BUILD__/, `${src} is unversioned`);
  }
});

test("scripts are fetched network-first", () => {
  const source = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
  assert.match(source, /destination === "script"[\s\S]*?fetch\(request\)/);
});
