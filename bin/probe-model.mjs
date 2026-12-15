#!/usr/bin/env node
// One short turn per role on the model API of config/factory.json `models` (G1 of SKILL-FACTORY.md): does this machine
// reach the API, does the key work, does each configured model answer, and with which snapshot. The drafter and the
// reviewer answer one word. The sandbox makes one real tool round trip, as in layer 5: offered the fake tools, it is asked
// to read a note in a skill folder of its workspace, gets the file back and answers with the word in it. The request
// after the tool call shows whether each tool call went back with its thought signature (Gemini 3 and later want it
// back). Before the turns, one free request lists the models the key may call (GET <endpoint>/../models): it tells a key
// that does not work, or belongs to another project, apart from a model or billing refusal on the turns (a Gemini 402
// "prepayment credits are depleted" on every model is the billing account, not the key or the model, docs/workflow.md).
// Prints names, models, counts and yes/no only, never a signature or the key; exit 1 if any role fails.
// Usage: node bin/probe-model.mjs [--config <factory.json>]   (key: $SF_MODEL_KEY or models.keyFile)
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadModelConfig, modelRunner, readModelKey } from "../lib/model.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROLES = ["drafter", "reviewer", "sandbox"];
const SLUG = "probe-note";
const WORD = "LANTERN";

/**
 * The free check: list the models the key may call. Returns one line, never the key; the error text is cut short and
 * anything shaped like a Google API key is masked.
 * @param {unknown} models config/factory.json `models`
 * @returns {Promise<{ ok: boolean, line: string }>}
 */
export async function keyCheck(models, { env = process.env, fetch = globalThis.fetch } = {}) {
  const c = loadModelConfig(models);
  const key = readModelKey(c, env);
  const url = new URL("models", c.endpoint.replace(/\/chat\/completions$/, "/"));
  let res;
  let text;
  try {
    res = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${key}` } });
    text = await res.text();
  } catch (err) {
    return { ok: false, line: `key   GET ${url.pathname} failed: ${String(err?.cause?.code ?? err?.message ?? err).slice(0, 120)}` };
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const mask = (t) => String(t).replace(/AIza[0-9A-Za-z_-]{10,}/g, "[key]").replace(key, "[key]").slice(0, 240);
  if (!res.ok) {
    const e = (Array.isArray(json) ? json[0] : json)?.error;
    return { ok: false, line: `FAIL  key GET ${url.pathname} HTTP ${res.status}: ${mask(e?.message ?? text)}` };
  }
  const ids = new Set((json?.data ?? []).map((m) => String(m?.id ?? "").replace(/^models\//, "")));
  const wanted = [...new Set(Object.values(c.roles))].map((m) => `${m} ${ids.has(m) ? "listed" : "not listed"}`);
  return { ok: true, line: `ok    key GET ${url.pathname} HTTP ${res.status}, ${ids.size} model(s); ${wanted.join(", ")}` };
}

/**
 * @param {unknown} models config/factory.json `models`
 * @param {{ env?: Record<string, string|undefined>, fetch?: typeof fetch, log?: (line: string) => void,
 *   error?: (line: string) => void }} [o]
 * @returns {Promise<number>} exit code
 */
export async function probe(models, { env = process.env, fetch = globalThis.fetch, log = console.log, error = console.error } = {}) {
  // Every request body, to read what went back after the tool call. The key travels in a header, never in a body.
  const sent = [];
  const watch = (url, init) => {
    try {
      sent.push(JSON.parse(init.body));
    } catch {
      sent.push(null);
    }
    return fetch(url, init);
  };
  let runner;
  try {
    runner = modelRunner(models, ROLES.map((r) => [`probe_${r}`, r]), { env, fetch: watch });
  } catch (err) {
    error(`ERROR ${err.message}`);
    return 1;
  }
  const work = mkdtempSync(join(tmpdir(), "skill-factory-probe-"));
  const ask = (name, text) => {
    writeFileSync(join(work, name), text);
    return join(work, name);
  };
  const plain = ask("plain.md", "This is a connectivity check. Reply with the single word OK and do not call any tool.\n");
  const tool = ask("tool.md", `This is a tool check. Call the read tool once with the path skills/${SLUG}/NOTE.md, then reply with the single code word that file holds and nothing else.\n`);
  const note = join(work, SLUG);
  mkdirSync(note);
  writeFileSync(join(note, "NOTE.md"), `The code word is ${WORD}.\n`);

  let failed = 0;
  try {
    const k = await keyCheck(models, { env, fetch });
    log(k.line);
    if (!k.ok) failed++;
  } catch (err) {
    failed++;
    log(`FAIL  key ${err.message}`);
  }
  for (const role of ROLES) {
    const agent = `probe_${role}`;
    const sessionKey = `agent:${agent}:probe`;
    const from = sent.length;
    try {
      if (role === "sandbox") await runner.installSkill({ agent, dir: note, slug: SLUG });
      const out = await runner.agentTurn({ agent, sessionKey, messageFile: role === "sandbox" ? tool : plain });
      const calls = (await runner.trajectory({ agent, sessionKey })).length;
      const reply = `reply ${JSON.stringify(out.text.trim().slice(0, 20))}`;
      if (role !== "sandbox") {
        log(`ok    ${role.padEnd(8)} ${reply}${calls ? `, ${calls} tool call(s)` : ""}`);
        continue;
      }
      // The last request carries every tool call of the turn back, each as the model sent it.
      const requests = sent.length - from;
      const back = requests > 1 ? (sent.at(-1)?.messages ?? []).filter((m) => m?.role === "assistant").flatMap((m) => m.tool_calls ?? []) : [];
      const signed = back.filter((c) => typeof c?.extra_content?.google?.thought_signature === "string" && c.extra_content.google.thought_signature).length;
      const line = `${role.padEnd(8)} ${reply}, ${calls} tool call(s), ${requests} request(s); thought signature on ${signed} of ${back.length} tool call(s) sent back`;
      const why = requests < 2 ? "no tool round trip" : !out.text.toUpperCase().includes(WORD) ? "the reply lacks the word in the file" : "";
      if (why) failed++;
      log(why ? `FAIL  ${line}: ${why}` : `ok    ${line}`);
    } catch (err) {
      failed++;
      log(`FAIL  ${role.padEnd(8)} ${err.message}`);
    }
  }
  const m = runner.models();
  log(`api ${m.api} at ${m.endpoint}${m.stopped ? `, stopped: ${m.stopped}` : ""}`);
  for (const a of Object.values(m.agents)) {
    log(`  ${a.role.padEnd(8)} ${a.model} served ${a.served.join(", ") || "-"}; stop ${a.stops.join(", ") || "-"}; ${a.usage.calls} request(s), tokens in ${a.usage.input}, out ${a.usage.output}`);
  }
  return failed ? 1 : 0;
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) {
  const i = process.argv.indexOf("--config");
  const config = JSON.parse(readFileSync(i > 0 ? process.argv[i + 1] : join(ROOT, "config/factory.json"), "utf8"));
  process.exit(await probe(config.models));
}
