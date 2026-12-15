// The run's time budget (lib/budget.mjs): SF_STOP_AT in epoch seconds, set by bin/cloud-nightly.sh for each part.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pastStop, stopAt, TIME_BUDGET } from "../lib/budget.mjs";
import { outcomeOf } from "../lib/state.mjs";

test("budget: no SF_STOP_AT, no budget; past it, no new turn", () => {
  assert.equal(stopAt({}), null);
  for (const bad of ["", "0", "-5", "soon"]) assert.equal(stopAt({ SF_STOP_AT: bad }), null, bad);
  assert.equal(stopAt({ SF_STOP_AT: "1700000000" }), 1700000000000);
  assert.equal(pastStop({}, Date.now()), false);
  assert.equal(pastStop({ SF_STOP_AT: "100" }, 99_999), false);
  assert.equal(pastStop({ SF_STOP_AT: "100" }, 100_000), true);
});

test("budget: a skill left at the stop waits for the next run, it is not an error", () => {
  assert.equal(outcomeOf(TIME_BUDGET), "deferred");
});

test("budget: the shipped stop minutes leave the 30-minute Cloud stage room for one more turn, the account and the push", () => {
  const { stopMinutes: m } = JSON.parse(readFileSync(new URL("../config/factory.json", import.meta.url), "utf8")).nightly;
  assert.ok(m.draft < m.factory && m.factory <= m.evals, JSON.stringify(m));
  assert.ok(m.evals <= 20, "evals stop at most 20 minutes after the step starts");
  const script = readFileSync(new URL("../bin/cloud-nightly.sh", import.meta.url), "utf8");
  for (const part of ["draft", "factory", "evals"]) assert.match(script, new RegExp(`SF_STOP_AT="\\$\\(stop_at ${part}\\)"`), part);
});
