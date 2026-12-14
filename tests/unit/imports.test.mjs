import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const JS_DIR = new URL("../../js/", import.meta.url).pathname;

test("every local module import carries the build version", async () => {
  for (const name of await readdir(JS_DIR)) {
    if (!name.endsWith(".js")) continue;
    const source = await readFile(join(JS_DIR, name), "utf8");
    const specs = [...source.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)].map((m) => m[1]);
    for (const spec of specs) {
      assert.match(spec, /\?v=__BUILD__$/, `${name} imports ${spec} unversioned`);
    }
  }
});
