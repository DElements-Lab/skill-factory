# skill-factory

Builds agent skills from links and drafts, checks them in layers, and publishes the ones that pass to the
department skill repos (IT-skills, MKT-Tiktok-Skills, MKT-Shopee-Skills, MKT-Content-Skills) or Common-Skills.
Runs on the IT Mac mini. Each Mac then installs released skills on its own (skills-sync, Harness gate, CodeGraph).
Plan and decisions: Google Chat space IT DEPT, task "Build automated skill factory on IT Mac mini".

Rule: a step a script or tool can do is never given to an AI.

## Layers

| Layer | What | Status |
|---|---|---|
| 1 | Remove links to repositories the review rejected (`config/rejected-repos.txt`); for skills taken from GitHub, the source repository must not be on that list, must carry an allowed licence (`licences` in `config/sources.json`), not be archived, and have a push within `maxIdleDays`; the file is pinned by commit and git blob SHA (`lib/upstream.mjs`) | done |
| 1b | Duplicates, by script before any AI: same file (blob SHA), same normalised name, or name + description too close (TF-IDF cosine ≥ `dedup.duplicateAt`) to a skill in the five repos, on this Mac (`corpus.localDirs`), selected earlier, or accepted earlier in the run (`lib/dedup.mjs`) | done |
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
node bin/select-skills.mjs --out <new-dir>                     # Loop A: library on Drive -> GitHub SKILL.md -> layers 1, 1b, 3, caps
node bin/select-skills.mjs --out <new-dir> --record            # same, and remember the selection so later runs skip it
node bin/import-manual.mjs <drafts-dir> --out <new-dir>        # layers 1 and 3 for hand-written drafts, nothing is pushed
node bin/factory.mjs <new-dir>                                 # layers 4-6, dry run: shows the release, pushes nothing
node bin/factory.mjs <new-dir> --publish                       # same, then commits, pushes and tags
```

`<new-dir>/report.json` lists every draft: `staged`, `refused` (see its PROVENANCE.md) or `not-a-skill`.

### select-skills (Loop A, `config/sources.json`)

Reads "AI platform — Facebook saved-video library.md" live from Drive with the service account key
`~/.config/skill-factory/drive-sa.json` (read-only scope; nothing is saved). Records are bucketed `repo` (links a GitHub
repository), `long` (no repository, real transcript) and `short`; only `repo` feeds this step, the others are counted.
GitHub is read with the read-only token (`~/.config/harness-mirror/github-token`, never the write token): about three
API calls per repository plus raw files pinned to the commit. Only standalone skills are taken (the folder holds
SKILL.md and nothing but `standaloneIgnore` files); a skill with scripts or references would arrive broken.
Candidates then go through `import-manual` itself (layers 1 and 3), the duplicate check, and the caps: `select.perTarget`
per department, `select.unrouted` for skills the routing table cannot place (the reviewer routes them),
`select.perSourceRepo` per repository, and never more than `maxPerRun` or what `maxNewSkillsPerDay` still allows today.
Repositories that more library videos link come first. The selected skills land in `<new-dir>` exactly like
`import-manual` output, so `node bin/factory.mjs <new-dir>` runs next; their PROVENANCE.md gains the upstream
repository, licence, copyright lines, commit, blob and the closest existing skills.
`<new-dir>/select-report.json` gives every repository and candidate with its status and reason;
`<new-dir>/work/` keeps the drafts and the import-manual runs. `--record` appends the selected candidates to
`stateFile` (JSON lines), and later runs skip them whatever the factory then decided; use it only for real runs.
`<new-dir>/factory-report-<run>.json` keeps the reviewer's raw replies, the sandbox tool calls and each release.
Stop all releases with `touch ~/.config/skill-factory/PAUSE`; the daily limit is `maxNewSkillsPerDay` in `config/factory.json`.
