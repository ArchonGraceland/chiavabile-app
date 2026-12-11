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
