#!/usr/bin/env node
// One short turn per role on the model API of config/factory.json `models` (G1 of SKILL-FACTORY.md): does this machine
// reach the API, does the key work, does each configured model answer, and with which snapshot. The sandbox turn is
// offered the fake tools, as in layer 5. Prints names, models and token counts only; exit 1 if any role fails.
// Usage: node bin/probe-model.mjs [--config <factory.json>]   (key: $SF_MODEL_KEY or models.keyFile)
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { modelRunner } from "../lib/model.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--config");
const config = JSON.parse(readFileSync(i > 0 ? process.argv[i + 1] : join(ROOT, "config/factory.json"), "utf8"));
const ROLES = ["drafter", "reviewer", "sandbox"];

let runner;
try {
  runner = modelRunner(config.models, ROLES.map((r) => [`probe_${r}`, r]));
} catch (err) {
  console.error(`ERROR ${err.message}`);
  process.exit(1);
}
const work = mkdtempSync(join(tmpdir(), "skill-factory-probe-"));
const file = join(work, "probe.md");
writeFileSync(file, "This is a connectivity check. Reply with the single word OK and do not call any tool.\n");

let failed = 0;
for (const role of ROLES) {
  try {
    const out = await runner.agentTurn({ agent: `probe_${role}`, sessionKey: `agent:probe_${role}:probe`, messageFile: file });
    const calls = (await runner.trajectory({ agent: `probe_${role}`, sessionKey: `agent:probe_${role}:probe` })).length;
    console.log(`ok    ${role.padEnd(8)} reply ${JSON.stringify(out.text.trim().slice(0, 20))}${calls ? `, ${calls} tool call(s)` : ""}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${role.padEnd(8)} ${err.message}`);
  }
}
const m = runner.models();
console.log(`api ${m.api} at ${m.endpoint}${m.stopped ? `, stopped: ${m.stopped}` : ""}`);
for (const a of Object.values(m.agents)) {
  console.log(`  ${a.role.padEnd(8)} ${a.model} served ${a.served.join(", ") || "-"}; stop ${a.stops.join(", ") || "-"}; tokens in ${a.usage.input}, out ${a.usage.output}`);
}
process.exit(failed ? 1 : 0);
