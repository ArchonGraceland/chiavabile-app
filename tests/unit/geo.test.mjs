import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../../js/geo.js", import.meta.url), "utf8");
const sandbox = { window: {}, fetch: async () => ({ ok: false, json: async () => ({}) }), AbortController, setTimeout, clearTimeout, console };
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const geo = sandbox.window.OpenDateGeo;

test("encodes Rome to sr2y", () => {
  assert.equal(geo.encode(41.9028, 12.4964, 4), "sr2y");
});

test("neighbours are nine unique cells", () => {
  const cells = geo.getGeohashWith8Neighbors("sr2y");
  assert.equal(cells.length, 9);
  assert.equal(new Set(cells).size, 9);
});

test("decode lands inside the cell", () => {
  const { latitude, longitude } = geo.decode("sr2y");
  assert.ok(Math.abs(latitude - 41.9) < 0.5);
  assert.ok(Math.abs(longitude - 12.5) < 0.5);
});
