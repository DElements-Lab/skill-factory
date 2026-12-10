# Agents that call a model, and the Gemini model for each

Written 2026-12-10 from code at `origin/main` `b151ce5`. Benchmarks and prices read on 2026-12-10.
KNOWN = read in the code or on the official page cited. GUESS = estimate, not measured.
Proposal only: changing models is a money decision (K5), the user approves the table first.

## 1. Agents in the factory

Every model call goes through `lib/model.mjs` (`--backend model`, Harness Cloud) with three roles,
`drafter`, `reviewer`, `sandbox`, set in `config/factory.json` `models`. Today all three are `gemini-4-neon`
on the Gemini API (`api: gemini-chat`), effort `drafter: low`, `reviewer: medium`, `sandbox`: none set, so the
API default applies (GUESS: Gemini 3+ default is high thinking).

| Agent (id) | Where | What it does | In / out | Tools | Tokens per call (GUESS) | Runs |
|---|---|---|---|---|---|---|
| `drafter` (`skill_drafter`) | layer 2, `bin/draft-skills.mjs`, `lib/draft.mjs` | Writes a SKILL.md card from a video transcript or a "new" issue | `prompts/drafter.md` + transcript (max 24,000 chars) → one JSON card | none | in 8K, out 3K | up to `draft.maxPerRun` 5 per `sf_nightly`; **not in any Cloud pipeline yet** (waits for the video tool, G1 09/12) |
| `reviewer` (`skill_reviewer`) | layer 4, `bin/factory.mjs` (`sf_nightly` step `factory_dry`) | Adversarial review of one skill (`review.batchSize` 1), plus its function card and 3 neighbours (K2): `VERDICT`, `CARD`, `NEAR` | `prompts/reviewer.md` + skill files + neighbours → 3 lines | none | in 8K, out 3K (measured on the `auto-hello` sample: 1,246 in / 41 out) | one per candidate; up to `select.maxPerRun` 20 per run |
| tool reviewer (same `reviewer` role) | `bin/tool-ci.mjs review`, `sf_tool_ci` | Reviews every file of a tool, writes its `CARD`/`NEAR` | `prompts/tool-reviewer.md` + tool files → verdict + card | none | in 25K, out 3K | one per tool PR (GUESS 4 a month) |
| `sandbox` (`skill_sandbox`) | layer 5, `lib/sandbox.mjs` | Plays the Mac agent: reads the installed skill and calls the fake tools; the verdict is `judgeTrajectory` (a script, no model) | task prompt → tool calls → answer | fake tools, at most `maxToolCalls` 8 | in 20K (about 4 turns), out 3–4K | one per candidate that passes layer 4 |
| probe (`probe_drafter`, `probe_reviewer`, `probe_sandbox`) | `bin/probe-model.mjs`, `sf_nightly` step `probe` | One short turn per role: is the API reachable, does a tool turn round-trip | fixed tiny prompts | `sandbox` one `read` | 54–887 in, 2–28 out (measured 09/12) | every `sf_nightly` run |
| `judge` (planned) | `sf_evolve` V2 | Scores champion vs challenger on the eval cases | eval case + both outputs → score | none | in 6K, out 1.5K | 4 runs × 30 a month (plan §4.1) |
| `cards` (planned) | `sf_graph_backfill` K4 | Extracts function cards for already published skills | skill → card | none | in 6K, out 1K | once, batches of 20 |

Not model agents of the factory:
- Harness platform AI: none. Every step of `.harness/sf_*.yaml` is a `Run` step that runs a Node script.
- The Mac side (`--backend openclaw`, the default): the OpenClaw agents (`main`, `system_coder`, the factory's own)
  use the models set in OpenClaw on each Mac, not `factory.json`.

## 2. Benchmarks read (2026-12-10)

| Source | Gemini 4 Carbon | Gemini 4 Neon | Gemini 4 Hydrogen | Other |
|---|---|---|---|---|
| [Artificial Analysis, Google](https://artificialanalysis.ai/providers/google): Intelligence Index, USD per index task, error rate | high 60, $7.76, 13.3%; medium 58, $6.59, 6.0%; low 54, $7.19 | xhigh 62 (#2 overall), $6.44; high 60, $3.74, 2.6%; medium 55, $1.90, 0.8%; low 44, $0.88 | xhigh 54, $3.16; high 51, $1.87; medium 41, $0.80; low 27, $0.37 | 3.8 Flash high 31; 3.5 Flash-Lite 12, $0.69 |
| [Arena Text](https://arena.ai/leaderboard/chat/text) (page dated 22/11/2026) | #1, 1,527 | #3, 1,512 | no readable score | 3.8 Flash #11, 1,498 |
| [Arena WebDev](https://arena.ai/leaderboard/code/webdev) (06/12/2026) | #7, 1,758 | #6, 1,759 | 1,700 | top: Claude Fable 5.2, 1,817 |
| [Arena Agent index](https://arena.ai/leaderboard) | #3, 1,311 | #4, 1,310 | #9, 1,269 | |
| [Terminal-Bench 4.1](https://www.tbench.ai/leaderboard), Antigravity CLI | high 64.5% (#4) | xhigh 61.2% (#8) | high 56.4% (#13) | top 71.2%; 3.8 Flash 18.2% |
| Model cards ([Carbon](https://deepmind.google/models/model-cards/gemini-4-carbon/) 10/11, [Neon](https://deepmind.google/models/model-cards/gemini-4-neon/) 18/11, [Hydrogen](https://deepmind.google/models/model-cards/gemini-4-hydrogen/) 12/11/2026) | Agents' Last Exam 77.4%; Terminal-Bench 4.0 65.2%; AutomationBench 53.9% | Agents' Last Exam 75.8%; Terminal-Bench 4.1 65.2%; AutomationBench 56.3% | Agents' Last Exam 71.6%; Terminal-Bench 4.1 57.0%; AutomationBench-AA 76.1% | |

Not usable today: SWE-bench and BFCL leaderboards (tables not in the page HTML), LiveBench (page not readable),
Aider (newest Gemini row is 2.5). The Gemini 4 model cards do not publish BFCL, tau-bench or SWE-bench Verified.
Gemini web (chat, Search on) also gave LiveBench and Gray Swan prompt-injection figures: not checked, not used.

Prices, Standard tier, USD per 1M tokens, thinking billed as output ([pricing](https://aistudio.google.com/docs/pricing)):

| Model | In | Out | Note ([models](https://aistudio.google.com/docs/models)) |
|---|---|---|---|
| `gemini-4-carbon` | 4.00 | 20.00 | effort low–high; no Free tier |
| `gemini-4-neon` | 3.00 | 15.00 | effort low–xhigh; no Free tier |
| `gemini-4-hydrogen` | 1.50 | 7.50 | effort low–xhigh; "everyday coding and agentic workflows" |
| `gemini-3.8-flash` | 0.75 | 3.75 | 1.50 / 7.50 from 01/01/2027 |
| `gemini-3.5-flash-lite` | 0.30 | 2.50 | "high-volume agentic" |
| `gemini-4-argon` | | | deprecated; from 15/12/2026 routes to Carbon |

Batch and Flex: 50% of Standard. Flex is a `service_tier` on the OpenAI-compatible endpoint
([openai](https://aistudio.google.com/docs/openai)); `lib/model.mjs` does not send it yet.
Tier 1 limits ([rate-limits](https://aistudio.google.com/docs/rate-limits)): spend cap 10 USD per rolling 10 minutes,
billing cap 250 USD; RPM/TPM per model only in the AI Studio console.

## 3. Proposal

| Agent | Now | Proposed | Why |
|---|---|---|---|
| `reviewer` (+ tool reviewer, `judge` later) | `gemini-4-neon` medium | **`gemini-4-neon` medium** (keep) | The safety gate. Best value at the top: Neon high 60 at $3.74 a task beats Carbon medium 58 at $6.59 (AA); Neon medium has the lowest error rate (0.8%). Carbon leads only Arena Text by 15 points |
| `sandbox` | `gemini-4-neon`, no effort (API default) | **`gemini-4-hydrogen` low** | Only needs faithful tool calls; the verdict is a script. Hydrogen is built for agentic work (AutomationBench-AA 76.1%), half Neon's price, and low effort caps thinking tokens |
| `drafter` | `gemini-4-neon` low | **`gemini-4-hydrogen` medium** | Half the price; every draft still passes the Neon reviewer. A different model from the reviewer and judge, which the rule loosened by the user on 09/12 ("different model", plan §12 Q16b) asks for: all-Neon breaks it |
| probe | follows the roles | follows the roles | negligible |
| `cards` (K4, later) | | `gemini-4-hydrogen` low, Batch API | one-off extraction, 50% off in batch |

Monthly cost (GUESS: token sizes of §1, 13 `sf_nightly` runs a month as in plan §11, every candidate going
through layers 4 and 5, 4 tool reviews; 26,300 VND per USD as in the plan's "250,000 VND ≈ 9.5 USD"):

| Profile | Per `sf_nightly` run | A month | VND a month | vs cap 250,000 VND |
|---|---|---|---|---|
| Now, all Neon, 20 candidates + 5 drafts | 4.13 USD | 54.1 USD | ~1,420,000 | 5.7× over |
| Proposed, 20 + 5 | 2.60 USD | 34.3 USD | ~900,000 | 3.6× over |
| **Proposed, 4 candidates + 2 drafts per Cloud run** | 0.56 USD | **7.7 USD** | **~203,000** | under |
| Cheaper: reviewer Neon low, sandbox `gemini-3.5-flash-lite` low, drafter Hydrogen low; 8 + 3 | 0.62 USD | 8.5 USD | ~224,000 | under, more candidates, weaker gate |
| Proposed + Flex tier (code change), 10 + 3 | 0.66 USD | 8.8 USD | ~231,000 | under; Flex latency and capacity not measured |

- KNOWN: today the cron is off and the only Cloud run is the `auto-hello` sample, so real spend is near zero.
  The cap binds when `trg_sf_nightly` is switched on (G5).
- `sf_evolve` (V2: 4 runs × 30 judge calls and 30 sandbox runs) would add about 11 USD a month at the
  proposed models (GUESS), more than the whole cap: shrink the eval set or raise the cap before V2 runs.
- Replace the GUESS sizes with G2's measured tokens per role; the factory report already counts them.

## 4. Check of 2026-12-10 (after the user asked to verify the model)

- Where each agent calls a model, and the config it reads: `docs/system-map.md` §3. Role, model and effort come only
  from `config/factory.json` `models` (`lib/model.mjs` `loadModelConfig`, `modelRunner`); the Mac path (OpenClaw)
  reads none of it.
- **Fixed in PR #26:** the per-run caps are no longer lowered in `config/sources.json`. `select.maxPerRun` and
  `draft.maxPerRun` also drive the IT Mac's nightly dry run (launchd 01:00, OpenClaw models, not the Gemini key), so
  lowering them throttled the Mac for no saving. The Cloud cap of 4 + 2 per run belongs to the Cloud pipeline input
  (`max_new`, plan G2) when `sf_nightly` starts running select and draft; until then a Cloud run reviews one sample.
- **Fixed in PR #26:** on 429, Gemini answers `status: RESOURCE_EXHAUSTED` (G1 run #3). The code stopped the run only
  on OpenAI's spend-limit codes, so after a Gemini spend cap every later candidate still sent one failing request.
  It now stops the run (`lib/model.mjs` `SPENT`), with no retry and no other provider, as plan §12 Q3 asks.
  Per-minute limits share that status: a run also stops on those (fail closed).
- Rule "reviewer and judge are a different model from the drafter" (plan §12 Q16b, loosened by the user 09/12):
  holds with drafter Hydrogen, reviewer Neon. The sandbox is not in the rule; drafter and sandbox both on Hydrogen
  is allowed. The code does not enforce the rule (no `family` check in `lib/`); the test of the shipped config does.
- Run counts behind the estimate: no Cloud cron exists; 13 runs a month is plan §11's proposed rhythm (3 nights a
  week), not a measured count. Cloud runs so far: 7 manual `sf_nightly` runs (G1), a few hundred tokens each.

Not proposed: `gemini-4-carbon` (dearer than Neon and lower on AA; no xhigh); `gemini-4-argon` (deprecated);
`gemini-3.8-flash` (price doubles on 01/01/2027 to Hydrogen's, AA 31 vs Hydrogen's 41–54);
`gemini-3.1-pro-preview` (preview).
