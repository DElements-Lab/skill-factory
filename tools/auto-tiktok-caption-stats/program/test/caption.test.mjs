import test from "node:test";
import assert from "node:assert/strict";
import { captionStats } from "../bin/caption.mjs";

test("counts Vietnamese characters as seen", () => assert.equal(captionStats("Áo đẹp\n").characters, 6));
test("finds hashtags, mentions and repeats", () => {
  const s = captionStats("Sale #aothun #AoThun @shop.vn #sale");
  assert.deepEqual(s.hashtags, ["#aothun", "#AoThun", "#sale"]);
  assert.deepEqual(s.mentions, ["@shop.vn"]);
  assert.deepEqual(s.repeated, ["#aothun"]);
});
test("empty caption", () => assert.deepEqual(captionStats(""), { characters: 0, hashtags: [], mentions: [], repeated: [] }));
