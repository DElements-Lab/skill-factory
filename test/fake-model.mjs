// The model API for tests that run a bin script: preloaded with `--import` (fakeModel below gives the arguments), it
// answers the POST requests to the Gemini endpoint from files in $SF_FAKE_MODEL and lets every other request through.
//   replies.json  reply text by the key of the message: the video, request, project or document id of a drafting turn,
//                 the skill name of a review turn. No reply: HTTP 504 "gateway timeout", as in an outage
//   tools.json    keys answered with a call of the tool "exec" instead
//   calls.log     one JSON line per request: { key, model, effort, tools, prompt }
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOST = "generativelanguage.googleapis.com";
const KEY_RE = /<[\w-]+ (?:video|request|project|document|name)="([^"]+)"[ >]/;

/**
 * @param {Record<string, string>} replies
 * @param {string[]} toolKeys
 * @returns {{ args: string[], env: object, calls: () => object[] }} node arguments and environment for a bin script
 */
export function fakeModel(replies, toolKeys = []) {
  const dir = mkdtempSync(join(tmpdir(), "sf-fake-model-"));
  writeFileSync(join(dir, "replies.json"), JSON.stringify(replies));
  writeFileSync(join(dir, "tools.json"), JSON.stringify(toolKeys));
  writeFileSync(join(dir, "calls.log"), "");
  return { args: ["--import", pathToFileURL(fileURLToPath(import.meta.url)).href],
    env: { ...process.env, SF_FAKE_MODEL: dir, SF_MODEL_KEY: "test-key-0123456789" },
    calls: () => readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

const dir = process.env.SF_FAKE_MODEL;
if (dir) {
  const realFetch = globalThis.fetch;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  globalThis.fetch = async (url, init) => {
    if (new URL(String(url)).host !== HOST) return realFetch(url, init);
    const body = JSON.parse(init.body);
    const prompt = body.messages.at(-1).content;
    const key = prompt.match(KEY_RE)?.[1] ?? null;
    appendFileSync(join(dir, "calls.log"), `${JSON.stringify({ key, model: body.model, effort: body.reasoning_effort ?? null, tools: Boolean(body.tools), prompt })}\n`);
    const answer = (message, finish) => json(200, { id: "r", model: body.model, choices: [{ message: { role: "assistant", ...message }, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 5 } });
    if (JSON.parse(readFileSync(join(dir, "tools.json"), "utf8")).includes(key)) {
      return answer({ content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "exec", arguments: JSON.stringify({ command: "ls" }) } }] }, "tool_calls");
    }
    const reply = JSON.parse(readFileSync(join(dir, "replies.json"), "utf8"))[key];
    return reply === undefined ? json(504, { error: { message: "gateway timeout" } }) : answer({ content: reply }, "stop");
  };
}
