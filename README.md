# skill-factory

Builds agent skills from links and drafts, checks them in layers, and publishes the ones that pass to the
department skill repos (IT-skills, MKT-Tiktok-Skills, MKT-Shopee-Skills, MKT-Content-Skills) or Common-Skills.
Runs on the IT Mac mini. Each Mac then installs released skills on its own (skills-sync, Harness gate, CodeGraph).
Plan and decisions: Google Chat space IT DEPT, task "Build automated skill factory on IT Mac mini".

Rule: a step a script or tool can do is never given to an AI.

## Layers

| Layer | What | Status |
|---|---|---|
| 1 | Remove links to repositories the review rejected (`config/rejected-repos.txt`) | done (offline list); licence/archived check via GitHub API: next |
| 2 | Generated skills: AI returns JSON, a template renders SKILL.md | next (manual imports keep their body) |
| 3 | Script pre-filter on top of the trusted validator: strict frontmatter, hidden characters, code fences, HTML, text rules in `config/rules.tsv` (`lib/checks.mjs`). Text rules can be phrased around: the security boundary is the agent's exec permissions plus layers 2, 4, 5 | done |
| 4 | Adversarial review by OpenClaw agent `skill_reviewer` (GLM, exec off), one line per skill; it also routes skills the table could not place (`lib/review.mjs`) | done |
| 5 | Sandbox: the skill is installed on `skill_sandbox` (exec denied), the agent is asked to follow it, and OpenClaw's runtime trajectory decides: only reads inside the skill folder pass (`lib/sandbox.mjs`) | done |
| 6 | Pause file, daily limit, names unique across the five repos, trusted validator on the whole repo, bot commit + next `Ver*` tag (`lib/publish.mjs`) | done |
| 7 | After install: re-check and auto-remove | later |

Routing (`config/routing.tsv`): one department matches → that repo; several → Common-Skills; none → the AI picks.

## Use (on the IT Mac, with OpenClaw's Node: `source ~/harness-oss/bin/openclaw-env.sh`)

```text
node --test                                                   # tests, Node 22+, no dependencies
node bin/import-manual.mjs <drafts-dir> --out <new-dir>        # layers 1 and 3, nothing is pushed
node bin/factory.mjs <new-dir>                                 # layers 4-6, dry run: shows the release, pushes nothing
node bin/factory.mjs <new-dir> --publish                       # same, then commits, pushes and tags
```

`<new-dir>/report.json` lists every draft: `staged`, `refused` (see its PROVENANCE.md) or `not-a-skill`.
`<new-dir>/factory-report-<run>.json` keeps the reviewer's raw replies, the sandbox tool calls and each release.
Stop all releases with `touch ~/.config/skill-factory/PAUSE`; the daily limit is `maxNewSkillsPerDay` in `config/factory.json`.
