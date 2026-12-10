# System map: skill factory (skills and tools)

Written 2026-12-10 from code at `main` `c4c54e1`, `infra/harness.json`, the IT Mac profile in harness.io
(`macmini/machines/it.conf`, `macmini/skill-factory/`) and the plan SKILL-FACTORY.md (bản 2).
KNOWN = read in code or config. GUESS = not measured. Models per agent: `docs/agent-models.md`.

## 1. Diagram

```mermaid
flowchart LR
  subgraph IN["Inputs"]
    LIB["Drive library<br/>video records + transcripts"]
    GH["GitHub skill packs<br/>(sources.json repoSources)"]
    ISS["Issues 'factory' label<br/>dept-mkt-ecom, dept-mkt-social"]
    TOOLSRC["tools/auto-NAME/<br/>branch of skill-factory"]
  end

  subgraph S["Skill line (select-skills / draft-skills / factory)"]
    L1["1 rejected repos, licence, archive"]
    L1b["1b duplicates: blob, name, TF-IDF"]
    L1c["1c structure graph, 3 neighbours"]
    L2["2 drafter (model)"]
    L3["3 script pre-filter + validator"]
    L4["4 reviewer (model)<br/>VERDICT, CARD, NEAR"]
    L5["5 sandbox (model, fake tools)<br/>judgeTrajectory (script)"]
    L6["6 pause, daily cap, names,<br/>validator, commit + tag"]
  end

  subgraph T["Tool line (sf_tool_ci)"]
    TC["check: layers 1, 3, tests,<br/>no network"]
    TR["review: reviewer (model)"]
    TP["release: program + companion skill"]
  end

  GH --> L1 --> L1b --> L1c --> L3
  LIB --> L2
  ISS --> L2
  L2 --> L1
  L3 --> L4 --> L5 --> L6
  TOOLSRC --> TC --> TR --> TP

  subgraph R["Target repos (GitHub, DElements-Lab)"]
    SF["skill-factory<br/>skills/it|common|manager|shopee-auto, tags auto/v*"]
    ECOM["dept-mkt-ecom<br/>skills/tiktok-auto, tags skills/v*"]
    SOC["dept-mkt-social<br/>skills/social-auto, tags skills/v*"]
    ST["skill-factory branch state<br/>published.jsonl, sources.jsonl, graph/, evals/<br/>(planned, §4)"]
  end
  L6 --> SF & ECOM & SOC
  TP --> SF & ECOM & SOC
  L6 -.state.-> ST

  subgraph MAC["Department Macs"]
    SYNC["skills-sync<br/>installs released tags"]
    GATE["local Harness OSS<br/>validate-skills"]
    OC["OpenClaw agents<br/>main, manager, system_coder"]
  end
  SF & ECOM & SOC --> GATE --> SYNC --> OC
```

Pipelines on Harness Cloud (project `skill_factory`) and the Mac job:

```mermaid
flowchart TB
  PR["PR to skill-factory"] -- "trg_sf_pr (ON)" --> CI["sf_ci: node --test, no secret"]
  HAND["run by hand (sf_admins)"] --> NI["sf_nightly: pause, probe models,<br/>factory_dry on auto-hello"]
  HAND --> TCI["sf_tool_ci: check, review, release"]
  HAND --> REV["sf_revert: remove / restore a skill"]
  HAND --> K0["sf_probe kind=codegraph"]
  HAND --> G3P["sf_probe kind=ruleset"]
  HAND --> BF["sf_graph_backfill: structure graph"]
  HAND --> EV["sf_evolve: refresh jobs, dry"]
  CRON["launchd 01:00 on the IT Mac (ON, dry)"] --> MACRUN["skill-factory-run.sh dry @ 49f7784<br/>select → factory, draft → factory<br/>(OpenClaw backend)"]
```

## 2. Short text

- Two lines feed the target repos. Skill line: GitHub packs (layer 1, 1b, 1c, 3) and videos or issues (layer 2
  drafter first), then layer 4 reviewer, layer 5 sandbox, layer 6 publish. Tool line: `sf_tool_ci` check, review, release.
- Published skills land in `skills/<group>-auto/` of a target repo with a release tag. Each Mac checks them with its
  own validator (local Harness OSS) and skills-sync installs them on the OpenClaw agent of the assignment line.
- Two places run the factory today:
  - **IT Mac**, launchd `local.skill-factory` every night at 01:00, mode `dry`, code pinned at `49f7784`,
    backend OpenClaw (models set in OpenClaw on the Mac, not the Gemini key). KNOWN: `it.conf` line 33.
  - **Harness Cloud**, backend `model` (Gemini API). Only `sf_ci` has a trigger (`trg_sf_pr`, on every PR). Every
    other pipeline runs by hand; no cron is on. `sf_nightly` only probes the models and reviews the `auto-hello` sample.
- Stop switch: Harness variable `sf_pause` (Cloud), file `~/.config/skill-factory/PAUSE` (Mac).
- Secrets (`infra/harness.json`): `sf_app_connect_key` (connector App), `sf_model_key_gemini` (in use),
  `sf_model_key_openai` (kept to fall back), `sf_app_publish_key` (declared, not created: G3). Not declared yet:
  `sf_app_read_key` (read App).
- GitHub Apps (plan §6.1): connector App (installed on `skill-factory`), read App and publishing App (not created: G3).

## 3. Agents (call a model) and workers (no model)

| Name | Kind | Runs where | Does | In → out | Model / effort (now) | Status |
|---|---|---|---|---|---|---|
| `skill_drafter` | agent | `bin/draft-skills.mjs:106` → `lib/draft.mjs:271` | layer 2: SKILL.md card from a video or issue | transcript (≤ 24,000 chars) → JSON card | Cloud: `models.drafter` `gemini-4-neon` low; Mac: OpenClaw (`draft.thinking` off) | Mac: dry nightly; Cloud: not wired |
| `skill_reviewer` | agent | `bin/factory.mjs:82,150` | layer 4 review + card + near | skill + 3 neighbours → `VERDICT`/`CARD`/`NEAR` | Cloud: `gemini-4-neon` medium; Mac: OpenClaw (GLM per README) | Mac: dry nightly; Cloud: dry on 1 sample |
| tool reviewer | agent | `bin/tool-ci.mjs:92,97` (role `reviewer`) | layer 4 for a tool | tool files → verdict + card | `gemini-4-neon` medium | not run yet |
| `skill_sandbox` | agent | `bin/factory.mjs:183` → `lib/sandbox.mjs:97` | layer 5: follow the skill with fake tools | task → tool calls → answer | Cloud: `gemini-4-neon`, effort not set; Mac: OpenClaw (exec denied) | Mac: dry nightly; Cloud: probe only |
| `probe_*` | agent | `bin/probe-model.mjs:39,62` | one short turn per role | fixed prompt → "OK" / file word | the three role models | Cloud: every `sf_nightly` |
| `judge` | agent | not written (V2) | score champion vs challenger | eval case + 2 outputs → score | proposed `gemini-4-neon` medium | not written |
| `cards` | agent | not written (K4 cards part) | cards of released skills | skill → card | proposed Hydrogen low, Batch | not written |
| select-skills | worker | `bin/select-skills.mjs` | layers 1, 1b, 1c, 3 on GitHub packs; caps | Drive library + GitHub → staged dir | none | Mac dry nightly |
| import-manual | worker | `bin/import-manual.mjs` | stage hand-given or drafted skills | dir → staged dir | none | Cloud `sf_nightly` (sample) |
| factory (script part) | worker | `bin/factory.mjs` | layers 3, 6, report, publish | staged dir → commit + tag (only with `--publish`) | none | dry everywhere |
| graph | worker | `bin/graph.mjs` | structure graph, layer 1c by hand | dirs → nodes/edges/cards jsonl | none | in select/draft |
| graph-backfill | worker | `bin/graph-backfill.mjs`, `sf_graph_backfill` | structure graph of released skills, blob check | checkouts → graph + report | none | written, not run on Cloud |
| evolve | worker | `bin/evolve.mjs`, `sf_evolve` | refresh jobs, weekly cap | state files + upstream → `evolve-report.json` | none | written, not run on Cloud |
| tool-ci check / release | worker | `bin/tool-ci.mjs` | tool layers 1, 3, tests; release | tool dir → report / commit + tag | none | not run yet |
| revert-skill | worker | `bin/revert-skill.mjs`, `sf_revert` | remove or restore a skill, next tag | slug → commit + tag | none | local tests only (needs G3) |
| app-token | worker | `bin/app-token.mjs` | App key → 1-hour token file | key env → token file | none | used by `sf_probe`, `sf_revert` |
| infra | worker | `bin/infra.mjs` | Harness entities as code | `infra/*.json` → Harness API | none | in use |
| codegraph-probe, ruleset-probe | worker | `bin/codegraph-probe.mjs`, `bin/ruleset-probe.mjs` | K0 and G3 probes | | none | K0 ran twice; G3 waits |
| validate-skills | worker | `tools/validate-skills.mjs`; Mac Harness OSS | trusted validator | repo → pass/fail | none | in use on Macs |
| skill-factory-run.sh | worker (Mac job) | launchd 01:00, IT Mac | runs select → factory, draft → factory | | OpenClaw agents | ON, dry |
| skills-sync | worker (Mac job) | each Mac | installs released skills | tags → agent skills | none | ON |

## 4. Where the Cloud state lives: a branch, not a new repo

The plan (bản 2, §4 and §6.1) put `published.jsonl`, `sources.jsonl`, `graph/` (`-auto` groups) and `evals/` in a new
private repo `skill-factory-state`. Its reason: the publishing App has Contents write on **every branch** of the repos
it is installed on. Installed on `skill-factory`, it could push to `main` (or a new branch) whose YAML a manual run
loads with every project secret. A separate repo kept that App off `skill-factory`.

That reason no longer stands on its own: `targets` already send `it`, `common`, `manager` and `shopee` to
`skill-factory` (`config/factory.json`, tags `auto/v*`, PR #5), so the publishing App must write to `skill-factory`
anyway once G5 publishes. The fence has to be rulesets on `skill-factory` in both designs.

**Proposed: branch `state` of `skill-factory`** (orphan branch: only state files, no code, no `.harness/`).
- Writes: the publishing App, through the step `state` at the end of a run. Read: the pipeline's own clone
  (`sf_evolve` already fetches `refs/heads/state` read-only, then drops the clone's credentials).
- Rulesets on `skill-factory` (G3, user-only clicks):
  - `main-protect` (exists): PR + check `sf_ci-test`; the App is not in its bypass, so it cannot push `main`.
  - new `state-only`: on `refs/heads/state`, block force push and deletion; no bypass needed for the App's fast-forward pushes.
  - new `no-other-branches`: restrict creation of branches other than `state` and `feat/**`-style work branches;
    bypass: repository roles that open PRs, not the App. Whether a ruleset bypass list takes the Write role: GUESS,
    checked by `sf_probe` (kind `ruleset`) before G5.
- Ways it fails, and the guard:

| Failure | Guard |
|---|---|
| App key leaks: writer on every branch of `skill-factory`, pushes a branch with changed YAML, a manual run of that branch reads every secret | rulesets above; triggers load YAML from `main` only; only `sf_admins` run pipelines by hand. Same exposure as publishing to `skill-factory` at all |
| Two runs push `state` at once: non-fast-forward | pipelines that write state share one Harness resource group; on a rejected push, fetch, re-append the run's lines (JSON lines, append only) and push once more; then fail red |
| History grows: every run rewrites `graph/*.jsonl` | a normal clone of `main` for code uses `--single-branch`; `state` is fetched `--depth 1`; files split per target before 100 MiB; if it still grows, the plan's option B (separate repo) comes back with the measured size as its reason |
| Someone opens a PR from `state` or merges it into `main` | orphan branch shares no history with `main`; `main-protect` needs review and `sf_ci` |

Nothing else changes for the Macs: they keep their local state files.
