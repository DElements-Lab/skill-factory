import test from "node:test";
import assert from "node:assert/strict";
import { words } from "../bin/words.mjs";

test("counts words across spaces and lines", () => assert.equal(words(" a b\nc "), 3));
test("empty text has no words", () => assert.equal(words(""), 0));
