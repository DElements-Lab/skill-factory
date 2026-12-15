// The run's time budget. A Harness Cloud Free stage ends at 30 minutes whatever the step's timeout (docs/workflow.md §5),
// and how long a model turn takes changes from day to day (16 s a drafting turn on 10/12, 60 s on 15/12), so a fixed
// number of skills cannot both fit and keep the output. bin/cloud-nightly.sh gives each part SF_STOP_AT, in epoch
// seconds: past it no new model work starts, and what was left waits for the next run (status deferred-time-budget).
// Without SF_STOP_AT (a run on a Mac, a test) there is no budget.

export const TIME_BUDGET = "deferred-time-budget";

/** SF_STOP_AT as epoch milliseconds, or null when it is not set or not a positive number. */
export function stopAt(env = process.env) {
  const n = Number(env.SF_STOP_AT);
  return env.SF_STOP_AT && Number.isFinite(n) && n > 0 ? n * 1000 : null;
}

/** True once the run is past SF_STOP_AT. */
export function pastStop(env = process.env, now = Date.now()) {
  const t = stopAt(env);
  return t !== null && now >= t;
}
