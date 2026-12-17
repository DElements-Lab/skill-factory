# skill-factory

Builds agent skills from links and drafts, checks them in layers, and publishes the ones that pass into each target's repo
(`targets` in `config/factory.json`): the platform or team folder of a split repo (`places`: `shopee/skills/<slug>/`, `teams/music/skills/<slug>/`), else
`skills/<group>-auto/<slug>/` (`groups`: it, tiktok, shopee, social, common, manager),
one commit and one release tag per target. tiktok goes to dept-mkt-ecom and content to dept-mkt-social, tagged `skills/vX.Y.Z`
(`tagPrefix`); it, common, manager and, until its Mac is ready, shopee stay in this repo, tagged `auto/vX.Y.Z` (`tagPrefixByRepo`).
The assignment line gives the group to `main` (`installAgent`; manager skills to `manager`). Human-written skills sit next to
them in the department repos.
The shared publishing pipeline runs on Harness Cloud (`sf_*`, `.harness/`). Staff use the skills in
Gemini web. What ran on the Macs before is in `legacy/` (why, and what still names it: `docs/legacy.md`). Code releases
of the factory itself are tagged `factory/vX.Y.Z` and do not install skills.
Plan and decisions: Google Chat space IT DEPT, task "Build automated skill factory on IT Mac mini".

Rule: a step a script or tool can do is never given to an AI.

## Install the personal Factory on Windows or macOS

Use the Full skill when you want an agent to propose **which personal skills to build** from your own notes. The agent reads the material you approve for that session. The bundled Node.js CLI checks the local source files, prepares the plan and packages the candidates you select. GitHub distributes the Factory code. Member requests, plans, receipts and ZIPs stay in your chosen folders unless you share them.

1. Sign in to the private repo. Open the **Personal Factory CI** run identified by your maintainer for the reviewed revision. When available, download its **personal-skill-factory-full** artifact and extract the GitHub wrapper to find `personal-skill-factory.zip` and `SHA256SUMS`. To make the same package from source, download the source ZIP at the specified commit or tag, extract it, open PowerShell or Terminal in the folder containing `tools`, and run `node tools/package-personal-factory.mjs "../factory-package"` with Node.js 24 and a fresh destination. Compare the inner ZIP's SHA-256 with `SHA256SUMS` using `Get-FileHash personal-skill-factory.zip` on Windows or `shasum -a 256 personal-skill-factory.zip` on macOS.
2. Extract the installable ZIP. Copy the **entire** `personal-skill-factory` folder into the active skills directory below. The installed folder should contain `SKILL.md`, `factory-version.json` and `bin/personal-skill-factory.mjs`. Local execution requires Node.js 24 in the environment that runs the CLI. There are no npm dependencies to install.
3. Start or reload your agent session and ask, for example, **“Use personal-skill-factory to propose Blender delivery skills from studio-notes.md. The target can export GLB in Blender.”** Give it only the files you want processed. Review the proposed names, workflows, checks and citations. Choose one, several or none. An Update also requires approval of the pinned base skill.
4. After the build, each individual ZIP in `<output>/result/skills/` contains one installable skill. Several selected skills also produce `<output>/result/bundle.zip`; the private build receipt is `<output>/result/receipt.json`. Import the chosen skill into its target agent and try its acceptance cases there. **Preview** means Factory checked the package and matched the source passages. The member reviews whether the proposed steps follow from those passages. The target agent and tools still need a real task test.

| Host | Where to load the Factory |
| --- | --- |
| Codex on a PC | Copy into `.agents/skills/` in your chosen project and start a new session there. Grant access to the separate request folder when needed. [Codex skills](https://learn.chatgpt.com/docs/build-skills) |
| OpenClaw | Copy into `skills/` in that agent's active workspace. Its execution environment must have Node.js 24, access to the request folder and permission to run the CLI. Use paths visible to that sandbox. [OpenClaw skills](https://docs.openclaw.ai/tools/skills) |
| Gemini CLI | With a working, entitled Gemini CLI installation and Agent Skills enabled, copy into `.gemini/skills/` in a trusted workspace. Check `/skills list` after reloading. [Gemini CLI skills](https://geminicli.com/docs/cli/skills/) · [Google account access changes](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals) |
| Gemini Apps in a browser | Supply the Factory's root `SKILL.md` as instructions and share only approved excerpts or files. Gemini proposes the jobs and returns JSON for you to save. Run the local CLI on your own PC, review the plan and select candidates. Then import each generated skill using your account's available upload option or use the extracted `SKILL.md` as chat instructions. [Gemini Apps upload requirements](https://support.google.com/gemini/answer/17094296) |

The [Full skill instructions](distribution/personal-skill-factory/SKILL.md) include a worked manifest and proposal for free-form notes. They also cover named SOPs that the CLI can read directly. To see the commands from the installed Factory directory, run `node bin/personal-skill-factory.mjs --help`. Keep inputs and generated skills in a separate personal folder. To change Factory versions, keep a backup of the previous installation outside the agent's skills directory, install one complete reviewed version, reload the session, and prepare the plan again.

## Member portal (local pilot)

Sign in to GitHub with access to the private DElements-Lab repository. Open the commit or version link provided by the pilot maintainer and download its source ZIP with **Code → Download ZIP**. Extract it into a new folder named for that version and open PowerShell on Windows or Terminal on macOS in the extracted folder that contains `apps`. Check `node --version` for Node.js 24, then run:

```sh
node apps/factory-web/server.mjs
```

Open **http://127.0.0.1:4173** on that computer. Choose **Điền mẫu Blender**, then **Phân tích tài liệu**. Review the candidate’s steps and source lines, then choose **Dựng và tải ZIP Preview**. The ZIP contains one `<skill-name>/SKILL.md`. Import it into the intended agent and test the cases on that host. The local portal holds up to 32 recent plans in memory for 30 minutes. Closing the server clears them. The portal runs without a model, cloud database or sign-in. Keep your Markdown and generated downloads outside the program folder so you can switch versions independently.

To update Factory, stop it with **Ctrl+C**, extract the new GitHub ZIP into a separate folder, and start the same command there. Run the Blender sample after changing versions to check that you can download a Preview. To roll back, stop the new copy and start the previous folder. Analyze your sources again after either switch to get a fresh proposal.

To update an installed skill, save the previous ZIP, rebuild from the same Markdown, and replace the one installed skill in your target agent. Keep backup folders outside the agent's active skill directory. Use the saved ZIP to restore the previous `SKILL.md` if needed.

For your own SOP, paste or select up to eight Markdown files, name the desired `##` workflow heading in your goal, and declare the capabilities available in the target host. Separate multiple requested headings with semicolons. A selected section uses the following form:

```markdown
## Blender GLB export
Trigger: A delivery collection is ready.
Outcome: A checked catalog.glb file.
Requires: blender.export-glb
1. Export only the delivery collection as catalog.glb.
Check: The file contains only the approved meshes.
```

Use consecutively numbered actions with one plain-text `Check:` per step. `Requires:` is optional. This local discovery path uses named procedures and their source wording. For free-form books or notes, use the Full skill above or prepare reviewed SOP sections for this portal. The build rechecks the selected plan, runs the generated-skill importer and package validator, reopens the archive and labels it **Preview**. Real host behavior needs a separate test.

By default the pilot starts with an empty catalog. To compare an existing member-visible catalog, set `SKILL_FACTORY_CATALOG` to a local JSON file containing the pinned catalog array from the [request schema](config/personal/request.schema.json) before starting the server. The server owns this catalog for the session. A compatible catalog row can carry a prior Factory skill as `base: {skillText, sha256}`. An append-only Update displays the pinned original and requires explicit approval of its digest. The build preserves the original steps and checks and returns a separate personal ZIP.

The [Personal Factory CI workflow](.github/workflows/personal-factory-ci.yml) runs the tests on pull requests and checks a freshly unpacked copy on Windows and macOS. Its default-branch manual pilot builds the checked-in synthetic Blender example and uploads its ZIP and verification files. To run the same checks locally, use `node tools/personal-pilot.mjs test` and `node tools/personal-pilot.mjs smoke <new-directory-outside-the-repo>`. The shared cloud portal and private member-job worker remain planned.

## Structured planner interface

Run the plan-only command with Node 24 from the repository root:

```sh
node bin/plan-personal-skills.mjs test/fixtures/personal-plan/blender.json
```

The command reads one JSON file and prints a proposal. The example requests one new Blender GLB delivery skill and reuses a matching preview skill. The KYC section contributes no skill. Each candidate includes its disposition, reason, cases and supporting passages. Treat the output as private wherever the input contains private text.

The [request schema](config/personal/request.schema.json) and [plan schema](config/personal/plan.schema.json) define the local interface. The request supplies the owner's goal, host capabilities, selected and authorized source IDs, and requested jobs. A job declares its proposed name, trigger, outcome, required rules, capabilities and acceptance cases. Provide every selected source. The catalog is an already authorized snapshot. For the local pilot the caller supplies those job and rule identifiers. The local portal can derive these inputs from named Markdown SOP sections. For free-form material, the Full skill can author a proposal for the local CLI. The authenticated cloud portal remains planned.

Use the example for the normalized source format. To supply Markdown directly, replace a source's `sections` with `markdown` and `bindings`. For example:

```json
{
  "id": "mixed-handbook",
  "revision": "handbook-pilot-v1",
  "markdown": "## GLB export\nExport only the delivery collection as catalog.glb.\n## KYC\nRequest proof of identity.",
  "bindings": [
    {"id": "catalog-export", "heading": "GLB export", "rules": ["blender.export"]}
  ]
}
```

Use simple top-level ATX sections for inline Markdown. For documents with Setext headings, HTML blocks, nested lists or block quotes, pass reviewed atomic sections. Bind every rule the job requires to an authorized passage. A missing rule or missing host capability blocks the candidate. The CLI reads inline data only. It does not call a model, run the drafter, or create a skill package.

## Layers

| Layer | What | Status |
|---|---|---|
| 1 | Remove links to repositories the review rejected (`config/rejected-repos.txt`); for skills taken from GitHub, the source repository must not be on that list, must carry an allowed licence (`licences` in `config/sources.json`), not be archived, and have a push within `maxIdleDays`; a licence, copyright or NOTICE file (or a REUSE `LICENSES/` folder) in the skill's folder or any folder above it, other than a copy of one at the root, refuses the skill; the file is pinned by commit and git blob SHA (`lib/upstream.mjs`) | done |
| 1b | Duplicates, by script before any AI: same file (blob SHA), same normalised name, or name + description too close (TF-IDF cosine ≥ `dedup.duplicateAt`) to a skill of the company catalog (`catalog/` of the state branch; without one, the repos in `dedupRepos` and the folders in `corpus.localDirs`), selected earlier, or accepted earlier in the run (`lib/dedup.mjs`) | done |
| 1c | Duplicates by structure, still before any AI: extractor 1 (`lib/graph.mjs`, no model) reads each skill's steps (headings, as "verb object" from `config/graph-vocab.json`), commands, tools, MCP servers and linked domains; the `dedup.neighbours` closest corpus skills (IDF-weighted Jaccard of call targets and of consecutive step pairs) go to the reports with the shared parts. Structure alone never refuses: a skill is refused only when one corpus skill reaches both `dedup.structureAt` and `dedup.functionAt` (description TF-IDF), both `null` until K5 measures them | done (thresholds unset) |
| 2 | Generated skills: agent `skill_drafter` (`models.drafter` in `config/factory.json`; no tools, one session per video) returns a JSON card; the script checks it (closed keys, limits, one-line plain text, every step tied to a real quote at its timestamp, no run of transcript words copied) and a fixed template renders SKILL.md (`lib/draft.mjs`). A turn that calls a tool is refused | done (manual imports keep their body) |
| 3 | Script pre-filter on top of the trusted validator: strict frontmatter, hidden characters, code fences, HTML, text rules in `config/rules.tsv` (`lib/checks.mjs`). Text rules can be phrased around: the security boundary is layers 2, 4 and 5 | done |
| 4 | Adversarial review by agent `skill_reviewer` (`models.reviewer`, no tools), one line per skill. It also reads the files shipped next to SKILL.md, each department's needs (`departments` in `config/factory.json`) and the closest installed skills from layer 1b, refuses duplicates in function and vague skills, and routes skills the table could not place. No verdict at all (reply cut off, gateway failure) is an error the next run retries, not a refusal (`lib/review.mjs`) | done |
| 5 | Sandbox: the skill is given to `skill_sandbox` (`models.sandbox`, fake tools that do nothing), the agent is asked to follow it, and the record of its tool calls decides: only reads inside the skill folder pass (`lib/sandbox.mjs`) | done |
| 6 | Pause file, daily limit, names unique across `dedupRepos` (read with the read-only token), trusted validator on the whole repo, bot commit + the repo's next `skills/v*` or `auto/v*` tag (`tagPrefix`, `tagPrefixByRepo`, `lib/publish.mjs`) | done |
| 7 | After install: re-check and auto-remove | later |

Routing (`config/routing.tsv`): one department matches → that target; several → `common`; none → the AI picks.
Marketing and SEO terms sit on the MKT Content line, so a pack that names no channel goes to `content` (`dept-mkt-social`).

## Use (the pipelines run these on Harness Cloud; by hand for tests: Node 24, model key in `$SF_MODEL_KEY`)

```text
node --test                                                   # tests, Node 22+, no dependencies
node bin/select-skills.mjs --out <new-dir>                     # Loop A: library on Drive -> GitHub SKILL.md -> layers 1, 1b, 3, caps
node bin/select-skills.mjs --out <new-dir> --record            # same, and remember the selection in the state file
node bin/draft-skills.mjs --out <new-dir>                      # library videos without a repository -> AI card -> layers 2, 1, 3, 1b
node bin/draft-skills.mjs --out <new-dir> --record             # same, and remember the videos and evaluations
node bin/import-manual.mjs <drafts-dir> --out <new-dir>        # layers 1 and 3 for hand-written drafts, nothing is pushed
node bin/factory.mjs <new-dir>                                 # layers 4-6, dry run: shows the release, pushes nothing
node bin/factory.mjs <new-dir> --publish                       # same, then commits, pushes, tags and records outcomes
node bin/revert-skill.mjs --repo <r> --slug <s> --reason "<why>"  # sf_revert, dry: what removing a factory skill would change
node bin/revert-skill.mjs ... --restore <s>@<X.Y.Z> --publish   # put back its copy at that release; commit + next tag
node bin/ruleset-probe.mjs --repo <r> --token-file <f> --askpass <f>  # sf_probe kind=ruleset: the writes a repo's rulesets must refuse
node bin/graph.mjs build --out <graph-dir> <label>=<dir>...     # structure graph: nodes/edges/cards.jsonl, extractors.json
node bin/graph.mjs near --graph <graph-dir> <SKILL.md>...       # layer 1c by hand: closest skills by structure, with why
node bin/graph-backfill.mjs --out <dir> [--graph <earlier>] <label>=<dir>...  # sf_graph_backfill: graph of released skills, blob check
```

`graph-backfill.mjs` (Harness pipeline `sf_graph_backfill`, run by hand, K4 structure part) builds the graph of
checkouts of released skills (for now only this repo's `skills/`), no model, nothing pushed, and writes
`backfill-report.json` next to it: counts per label, artefacts rebuilt and reused, and a `WARNING` for every artefact of
`--graph` whose blob changed or whose file is gone (K3's blob check). The department repos wait for the read App
(`sf_app_read_key`); the cards part is not done yet.

`graph.mjs build` keeps what an earlier run wrote for other labels and re-reads only skills whose blob changed; a new
extractor or vocabulary version (`version` in `config/graph-vocab.json`) drops the other labels until they are built
again. It reads every `TOOL.json` too (staged `tools/<name>/program/`, released `<platform>/programs/<name>/`): an
artefact node with `type: "tool"`, `derived_from` its upstream repo or issue, `defines` the symbols its Node files export
and its bash functions, `imports` the Node built-ins it uses, `calls` the programs it runs, and a card from `TOOL.json`
and the companion skill's description (`extraction.model` `none`); the card layer 4 writes in `sf_tool_ci` (prompt
`tool-reviewer-card/1`) takes its place. Layer 1c compares
skills only. The graph is derived data: rebuilt from the skills and tools, never their only copy.

`revert-skill.mjs` (Harness pipeline `sf_revert`, run by hand) touches only factory skills (`skills/<group>-auto/`, or a platform or team folder with `PROVENANCE.md`); a group left empty
loses its `assignments.conf` line, a restore brings the old line back. Old tags are never deleted or moved.

`ruleset-probe.mjs` (Harness pipeline `sf_probe`, kind `ruleset`, run by hand at G3) pushes, with the publishing App's token, a
file under `tools/` and an `assignments.conf` edit (to new `sf-probe/<run>-*` branches, never `main`), the tag
`kit/v9.9.9`, and moves then deletes the oldest release tag. Each must come back refused by a ruleset (GH013); a
moved or deleted release tag is put back at once, any other write that goes through is listed for an admin.

`<new-dir>/report.json` lists every draft: `staged`, `refused` (see its PROVENANCE.md) or `not-a-skill`.

### select-skills (Loop A, `config/sources.json`)

Reads "AI platform — Facebook saved-video library.md" live from Drive with the service account key
`~/.config/skill-factory/drive-sa.json` (read-only scope; nothing is saved). Records are bucketed `repo` (links a GitHub
repository), `long` (no repository, real transcript) and `short`; only `repo` feeds this step, the others are counted.
`repoSources` adds repositories that other files name. Each entry has a `label` and either a Drive `folderId` or a
local `file`. For a folder, `name` (a regular expression) picks the files and `files` caps how many are read, newest
first. `unzip` reads only the matching entries of a zip archive. Zip64, encrypted or unknown-compression entries are
refused, and inflating stops at `drive.maxBytes`. The shipped list is empty: the research files it read are gone from
the IT Knowledge folder, and sf_nightly copies no upstream SKILL.md (`candidatesPerRun` 0). A file or source that
cannot be read is reported (`select-report.json` `repoSources`, a `WARNING` line on stderr) and the run goes on with
the rest. The same goes for a folder where no file matches `name`, a zip without an entry matching `unzip`, and a
source naming more than `select.maxRepos` repositories (it keeps the first ones). At most `select.maxRepos`
repositories are looked up: those holding a skill to try again first, then the better Audit levels, then library links,
then the ones more sources name. The rest are skipped with a `WARNING`.
An entry with `"role": "priority"` is the Audit (`lib/audit.mjs`): `data/audit.json` of the private audit repository,
read as `{ "label", "github": "owner/repo", "ref", "path", "role": "priority" }` through the contents API with the
read-only token (a 404 notes that the token may not see the repository). Each row of its `repos` list gives the
repository its `url` names on GitHub (else a `repo` holding only `owner/repo`) the score `select.priority.levels` lists
for its `select.priority.column` field (`tier`: adopt 4, pilot 3, watch 2, unknown 1, reject 0); a repository it does not
rank, or ranks with a text not listed, scores `select.priority.unknown`. Repositories scoring `select.priority.candidateAt`
(4, adopt only, for the first runs; 3 adds pilot) or more are candidates as well, best first, at most `select.maxRepos`; the others are only ranked. A score of 0 ranks
last and drops nothing: a person bans a repository in `rejected-repos.txt`. A priority source whose files have no `repos`
list holding the field fails with a `WARNING`, so every repository goes back to neutral; a file that is not JSON, and
texts not listed, are named in a `WARNING` too. `select-report.json` keeps each repository's and candidate's `audit`
(level, score, source). No Audit entry is configured yet: it goes in once the read App can see the audit repository
(SKILL-FACTORY.md, E1).
GitHub is read with the read-only token (`~/.config/harness-mirror/github-token`, never the write token): about three
API calls per repository plus raw files pinned to the commit. Only standalone skills are taken (the folder holds
SKILL.md and nothing but `standaloneIgnore` files); a skill with scripts or references would arrive broken.
Candidates then go through `import-manual` itself (layers 1 and 3), the duplicate check, and the caps: `select.perTarget`
per department, `select.unrouted` for skills the routing table cannot place (the reviewer routes them),
`select.perSourceRepo` per repository, and never more than `maxPerRun` or what `maxNewSkillsPerDay` still allows today
minus the selections still on their way to the factory.
Repositories that more library videos link come first, then those more other sources name (PROVENANCE.md lists
both). The selected skills land in `<new-dir>` exactly like
`import-manual` output, so `node bin/factory.mjs <new-dir>` runs next; their PROVENANCE.md gains the upstream
repository, licence, commit, blob and the closest existing skills. The repository's root licence and NOTICE files
are shipped next to SKILL.md unchanged (checked against their blob SHA, at most `maxLicenceBytes`, layer 3 text checks);
a repository without a licence text (a NOTICE alone is not one), or whose file fails a check, is refused
(`refused-licence-file`). This runs before the duplicate check, so a skill that cannot ship never takes a name from one that can.
`<new-dir>/select-report.json` gives every repository and candidate with its status and reason;
`<new-dir>/work/` keeps the drafts and the import-manual runs. `--record` appends the selected candidates to
`stateFile` (JSON lines, `lib/state.mjs`); use it only for real runs. `factory.mjs --publish` appends an outcome per
skill it decided on (`--sources` names that state file): released or refused closes the candidate for good; deferred
(daily limit, pause) or an error lets the next run select it again, ahead of new candidates, until `select.maxErrors`
errors. Those close it only for `select.errorCooldownDays` after the latest error (a gateway or GitHub outage must not
shut a good skill out for ever); it then gets one more try, and one more error closes it for another cooldown.
A selection without an outcome counts as on its way for `select.inFlightDays` days (not selected again, uses up
room), then as lost: one error, and free again. A factory step that fails (review turn, sandbox, validator, push) marks
its skills as errors instead of stopping the run. When a repo's commit fails (validator, git), its skills are published
again one at a time, so only the skill that fails is an error. A push that fails on this side counts as done when the
remote branch tip is the commit. Once the commit is pushed the skills are released even if the release tag fails to push
(the report warns and `factory.mjs` exits 3; 2 is a usage error): the repo's next tag points past that commit, and the Macs install
them then. Nothing is selected while the pause file exists. `select-report.json` `state` counts closed, in-flight and retried candidates.
`<new-dir>/factory-report-<run>.json` keeps the reviewer's raw replies, the sandbox tool calls and each release.

### draft-skills (Loop A, `draft` in `config/sources.json`)

Reads the same library live and drafts from `long` records (no repository, a real transcript) that are neither closed
nor on their way to the factory: videos drafted before and free again first, then longer transcripts. Never more videos
than `draft.maxPerRun` or the day's room (the same room select-skills uses, so the two share `maxNewSkillsPerDay`;
nothing while paused). Before any AI turn it checks the token, runs import-manual on no drafts (its config, routing
table, rules and rejected list), builds the duplicate corpus and finds the agent, so a setup fault stops the run with
nothing spent or recorded. Each video gets one turn in a session of its own on
`draft.agent`; the prompt (`prompts/drafter.md`) holds the department needs from `config/factory.json` and the
`draft.components` list. The card is one of:
- `skill`: rendered to SKILL.md in English, then import-manual `--origin generated` (layers 1 and 3; a link outside
  github.com refuses it) and the duplicate check, then staged like select-skills output, with `source` (the video) in
  `report.json` so `factory.mjs --publish` records its outcome. PROVENANCE.md names the video, its creator and the
  timestamps each step came from, never the transcript's words (the videos carry no licence).
- `upgrade`: an idea for one of the company's own systems. `--record` appends it to `draft.evaluationsFile` and rewrites
  `draft.upgradeReport`, a page of unverified AI opinion for a person to read; it never becomes a skill.
- `none`: nothing to learn.

Before the videos come the candidates of the source list (`sources`, `docs/sources.md`): projects of the Audit page on
Vercel, pages of the knowledge files on the company Drive and the departments' own documents, at most `draft.maxTries`
turns per kind. The run prints one line per source with its candidates, open, closed and in flight, and
`draft-report.json` `sources` keeps them; a source that cannot be read is a `WARNING`. One more source is one more entry.

With `--record` every video decided here gets a state line: the staged skill a `candidate` line (the factory closes or
frees it), the rest an outcome. No skill in it, an upgrade, a tool call, a layer 3 refusal or a duplicate close the
video for good; a card that fails the checks or a failed turn is an error, drafted again first next run (the same
`select.maxErrors` and cooldown). A turn that fails but whose trajectory shows a tool call is a tool call. Two failed
turns in a row are an outage: the run stops there, records nothing for those two videos and exits 1. When a step after
the turns fails (import-manual, a file copy), the run stages nothing, its drafted skills are errors, the other videos
are still recorded, and it exits 1. The creator name in PROVENANCE.md keeps letters, digits, spaces, `-` and `_` (40 at
most) and is written as `unknown` when layer 3 refuses it. A video edited in the library after it was decided is not
drafted again.
`<new-dir>/draft-report.json` keeps every video's status, the model's reason, the quotes and the raw reply: it stays on
the machine of the run. Tests replace the model API with `test/fake-model.mjs`.
Stop all releases with `touch ~/.config/skill-factory/PAUSE`; the daily limit is `maxNewSkillsPerDay` in `config/factory.json`.

### Issue requests (Loop A, `intake` in `config/sources.json`)

A third source of drafts: requests filed with the forms in `infra/issue-forms/` (`skill-new.yml`, `skill-change.yml`,
`tool-new.yml`)
on the department repositories in `intake.repos`, under the `owner` of `config/factory.json`. An admin copies the forms
to `.github/ISSUE_TEMPLATE/` of each repository (the publishing App may not write `.github/`) and creates the label.
`lib/issues.mjs` reads, with the read-only token, only issues that are open, carry `intake.label` (adding it is the
approval at the door) and were written by an author whose `author_association` is in `intake.associations`; pull
requests are left out. An issue already decided or on its way to the factory (state key `issue|owner/repo#n`, the same
rules as a video) is not read again; one that ended in an error comes first. At most `intake.maxPerRun` a run, oldest
first. Every other labelled issue is listed with its reason: another author, not one of the forms (`Loại`, `Việc cần làm`
and `Đầu vào và đầu ra` are required), a change request without a valid skill name, a body over `intake.maxBodyChars`,
over the cap. A "new" request is drafted like a long video; a "change" request names the skill to improve. Issue text is
outside data: it reaches the drafter only as data and passes every layer a video candidate passes.

New requests come before videos in the run's room (`min(draft.maxPerRun, day's room)`); videos get what is left. A
"change" request is never drafted here: it is listed under `intake.improve` of `draft-report.json` for sf_evolve
(SKILL-FACTORY.md §3.4), and a "tool" request under `intake.tools` for sf_tool_ci (below); neither is capped or counted.
A skill drafted from a request records it in its `## Source` section (the issue, who asked, the request lines the steps
come from), and the release commit carries a `Fixes owner/repo#n` line so the issue links to the release (whether GitHub
closes an issue in another repository from that line is not yet checked).

### Tools (Loop T, `sf_tool_ci`, SKILL-FACTORY.md §3.5)

A tool is a small program the agent runs, with a companion skill that says when and how. It is staged on a branch as
`tools/auto-<name>/program/` (shipped as it is, `TOOL.json` included) and `tools/auto-<name>/skill/SKILL.md` (named like the
tool, naming `auto-<name>/<entry>`). `TOOL.json` (`lib/tool.mjs`): `name`, `version` (X.Y.Z), `entry`, `runtime` (`node` or
`bash`, nothing installed), `files` (every file with its sha256), `licence` (`sources.json` `licences`), `derived_from`
(`null` or `{repo, commit}`, then a LICENSE or NOTICE file is listed), `issue` (the "Tool mới" issue it answers, needed
when `derived_from` is `null`), `skill`, `tests`, `sample` (`args`, optional `stdin`, `expect`: the exact output).

    node bin/tool-ci.mjs check --tool auto-<name> [--no-net] [--report r.json]
    node bin/tool-ci.mjs review --tool auto-<name> --report r.json --target tiktok --out v.json
    node bin/tool-ci.mjs release --tool auto-<name> --report r.json --review v.json --target tiktok --platform tiktok [--publish]

`check` runs nothing until the static layers pass: no unlisted or changed file, text only, imports of Node built-ins or
listed files only, no GNU-only bash (`sed -i`, `date -d`, `grep -P`, `stat -c`, `xargs -r`, `find -printf`, `base64 -w`).
Then the tests and the sample case run with `env -i`; in sf_tool_ci as user `node` and with `--no-net`, inside a network
namespace (`unshare -n`, else `unshare -rn`), and when neither can be made nothing runs and the check fails. `review`
(layer 4, key `SF_MODEL_KEY`) starts only on such a report: one reviewer turn (`prompts/tool-reviewer.md`) on every file
of the tool between per-run random tags, with its three closest staged tools by name and description; it passes only on
a sure "pass" for that target, and a tool over 400,000 characters is refused unread. `release` refuses without a passing
review and check on the same `TOOL.json`, and a version not above the one in the target repo. It replaces
`<platform>/programs/<name>/` whole, puts the skill in the folder `releaseUnit` names (`<platform>/skills/<name>/` in a split repo), and tags the repo's next
`skills/v` release; without `--publish` it only prints the change. A first version is released only by a person running
sf_tool_ci with `mode=publish`. Not yet: CodeGraph (after K0).
