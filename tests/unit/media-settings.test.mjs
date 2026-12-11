import test from "node:test";
import assert from "node:assert/strict";
import { normalizeServer, uploadTargets, defaultMediaSettings, ownServerOk } from "../../js/media-settings.js";

test("normalizes https and strips trailing slashes", () => {
  assert.equal(normalizeServer("https://media.example.com/"), "https://media.example.com");
  assert.equal(normalizeServer("https://media.example.com/path/"), "https://media.example.com/path");
});

test("allows http only on loopback", () => {
  assert.equal(normalizeServer("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(normalizeServer("http://example.com"), "");
  assert.equal(normalizeServer("ftp://example.com"), "");
});

test("own mode targets own server and optional mirrors", () => {
  const settings = { ...defaultMediaSettings(), mode: "own", ownServer: "https://m.example.com", mirrorToDefaults: false };
  assert.deepEqual(uploadTargets(settings), ["https://m.example.com"]);
  assert.deepEqual(uploadTargets({ ...settings, mirrorToDefaults: true }), ["https://m.example.com", "https://blossom.primal.net", "https://blossom.nostr.build"]);
});

test("local mode uploads nothing", () => {
  assert.deepEqual(uploadTargets({ ...defaultMediaSettings(), mode: "local" }), []);
});

test("own mode needs a server", () => {
  assert.equal(ownServerOk({ mode: "own", ownServer: "" }), false);
  assert.equal(ownServerOk({ mode: "own", ownServer: "https://m.example.com" }), true);
});
