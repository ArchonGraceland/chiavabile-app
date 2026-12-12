import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = globalThis;
await import("../../js/reputation.js");
const rep = globalThis.ChiavabileReputation;

test("trust score ranks verified and vouched profiles higher", () => {
  const base = { updated_at: Math.floor(Date.now() / 1000) };
  const plain = rep.score(base, { vouches: 0, meets: 0, replyRate: 0 });
  const trusted = rep.score({ ...base, verifiedSelfie: true }, { vouches: 2, meets: 1, replyRate: 80 });
  assert.ok(trusted > plain);
});

test("event kinds stay distinct", () => {
  assert.equal(new Set(Object.values(rep.K)).size, Object.keys(rep.K).length);
});
