#!/usr/bin/env bash
# sf_nightly on Harness Cloud, one step (docs/workflow.md §2 S0-S9, §5; user's choices Q2/Q3 of 10/12):
#   prepare  App tokens for this run (read: every target repo + readExtraRepos; publish: the target repos), revoked on
#            exit; the askpass helper, the trusted validator from dept-it main, the Drive key if the secret is set;
#            the `state` branch of skill-factory checked out (created on the first run).
#   plan     bin/nightly.mjs plan: stop at the month's spend cap, canary size, dry after red publish runs.
#   run      select-skills, draft-skills (the duplicate corpus is catalog/ of the state branch when
#            sf_catalog wrote one), then factory.mjs on each staged set; with --publish and --record only when the
#            plan says publish. A failing part is noted and the next part still runs.
#   review   bin/bapm-review.mjs: the BA/PM rule criteria on every catalog row, written into catalog/ (M2).
#   evals    bin/eval-skills.mjs: the trial cases of released skills never graded, changed, or graded long ago (SF-11,
#            SF-12), into evals/ of the state branch. New skills are graded before release, inside factory.mjs.
#   account  bin/nightly.mjs account, then the state branch is pushed (also after a failure).
# Env: SF_MODE dry|publish, SF_READ_KEY, SF_PUBLISH_KEY, SF_MODEL_KEY, SF_DRIVE_SA (optional, the key file's JSON).
# Time budget (lib/budget.mjs): a Harness Cloud Free stage ends at 30 minutes. Each model part gets SF_STOP_AT, this
# script's start plus nightly.stopMinutes of config/factory.json; past it no new model turn starts and the rest waits.
# Exit 0 when every part ran green (or the run stopped at the cap), 1 when a part failed.
set -u
T0="$(date +%s)"
MODE="${SF_MODE:-dry}"
case "$MODE" in dry|publish) ;; *) echo "SF_MODE must be dry or publish" >&2; exit 2 ;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# What the clone step left for the Harness connector must not reach GitHub from here.
rm -f "$HOME/.netrc"
git config --local --unset-all 'http.https://github.com/.extraheader' || true

cfg() { node -p "$1"; }
owner="$(cfg 'require("./config/factory.json").owner')"
targets="$(cfg 'require("./config/factory.json").dedupRepos.join(",")')"
extra="$(cfg '(require("./infra/account.json").github.readExtraRepos || []).join(",")')"
read_app="$(cfg 'require("./infra/account.json").github.readAppId || ""')"
pub_app="$(cfg 'require("./infra/account.json").github.publishAppId || ""')"
# stop_at <part>: epoch seconds at which <part> starts no new model turn; empty (no budget) when the config has none.
stop_at() {
  local m; m="$(cfg "(require('./config/factory.json').nightly.stopMinutes || {})['$1'] || ''")"
  [ -n "$m" ] && echo $((T0 + m * 60))
}
[ -n "$read_app" ] && [ -n "$pub_app" ] || { echo "App ids missing in infra/account.json" >&2; exit 1; }

tok="$HOME/.config/harness-mirror"
bin="$HOME/skills-sync/bin"
W="$(mktemp -d)"
mkdir -p "$tok" "$bin" "$HOME/.config/skill-factory"
chmod 700 "$tok" "$HOME/.config/skill-factory" "$W"

revoke() {
  [ -s "$1" ] || return 0
  node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8").trim();fetch("https://api.github.com/installation/token",{method:"DELETE",headers:{Authorization:"Bearer "+t,Accept:"application/vnd.github+json"}}).then(r=>console.log("token revoked: HTTP "+r.status),e=>console.log("revoke failed: "+e.message))' "$1"
  rm -f "$1"
}
cleanup() { revoke "$tok/github-write-token"; revoke "$tok/github-token"; rm -f "$HOME/.config/skill-factory/drive-sa.json"; }
trap cleanup EXIT

echo "== prepare"
node bin/app-token.mjs --app-id "$read_app" --owner "$owner" --repos "$targets${extra:+,$extra}" \
  --permissions contents:read,issues:read --key-env SF_READ_KEY --out "$tok/github-token" || exit 1
node bin/app-token.mjs --app-id "$pub_app" --owner "$owner" --repos "$targets" \
  --permissions contents:write --key-env SF_PUBLISH_KEY --out "$tok/github-write-token" || exit 1
unset SF_READ_KEY SF_PUBLISH_KEY
cat > "$bin/askpass.sh" <<'EOF'
#!/bin/sh
case "$1" in
  Username*) printf '%s\n' "$HARNESS_GIT_USER" ;;
  *) tr -d '\r\n' < "$TOKEN_FILE" ;;
esac
EOF
chmod 700 "$bin/askpass.sh"
git_as() { # git with one token file, never on the command line
  local file="$1"; shift
  GIT_ASKPASS="$bin/askpass.sh" GIT_TERMINAL_PROMPT=0 HARNESS_GIT_USER=x-access-token TOKEN_FILE="$file" \
    git -c credential.helper= "$@"
}
# The trusted validator is dept-it's, as on every Mac (deploy.sh copies it from there), not this repo's copy.
node -e '
const [file, repo, out] = process.argv.slice(1);
const t = require("fs").readFileSync(file, "utf8").trim();
fetch(`https://api.github.com/repos/${repo}/contents/tools/validate-skills.mjs?ref=main`,
  { headers: { Authorization: `Bearer ${t}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } })
  .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); require("fs").writeFileSync(out, await r.text()); })
  .catch((e) => { console.error(`trusted validator: ${repo} not readable: ${e.message}`); process.exit(1); });
' "$tok/github-token" "$owner/dept-it" "$bin/validate-skills.mjs" || exit 1
echo "validator: dept-it main, sha256 $(sha256sum "$bin/validate-skills.mjs" | cut -c1-16)"
drive=no
if [ -n "${SF_DRIVE_SA:-}" ]; then
  # A Harness file secret may arrive as base64 of the file.
  case "$SF_DRIVE_SA" in
    "{"*) printf '%s' "$SF_DRIVE_SA" > "$HOME/.config/skill-factory/drive-sa.json" ;;
    *) printf '%s' "$SF_DRIVE_SA" | base64 -d > "$HOME/.config/skill-factory/drive-sa.json" ;;
  esac
  chmod 600 "$HOME/.config/skill-factory/drive-sa.json"
  drive=yes
fi
unset SF_DRIVE_SA
STATE="$W/state"
if git_as "$tok/github-token" clone -q --depth 1 --branch state "https://github.com/$owner/skill-factory.git" "$STATE" 2>/dev/null; then
  echo "state: $(git -C "$STATE" rev-parse --short HEAD)"
else
  echo "state: no state branch yet, starting one"
  git init -q -b state "$STATE"
  git -C "$STATE" remote add origin "https://github.com/$owner/skill-factory.git"
fi

echo "== plan ($MODE)"
plan="$(node bin/nightly.mjs plan --state "$STATE" --out "$W/cfg" --mode "$MODE")" || exit 1
echo "$plan"
get() { printf '%s' "$plan" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
ok=true
eff=dry
if [ "$(get run)" = true ]; then
  [ "$(get publish)" = true ] && eff=publish
  rec=""; pub=""
  [ "$eff" = publish ] && { rec="--record"; pub="--publish"; }
  C=(--config "$W/cfg/factory.json" --sources "$W/cfg/sources.json")
  if [ "$drive" = yes ]; then
    echo "== select"
    node bin/select-skills.mjs --out "$W/select" $rec "${C[@]}" || { ok=false; echo "select failed"; }
    echo "== draft"
    SF_STOP_AT="$(stop_at draft)" node bin/draft-skills.mjs --out "$W/draft" $rec "${C[@]}" || { ok=false; echo "draft failed"; }
  else
    echo "== select, draft: skipped, secret sf_drive_sa not set (the library and the repo sources are on Drive)"
  fi
  for set in select draft; do
    [ -d "$W/$set" ] && [ -n "$(ls -A "$W/$set" 2>/dev/null)" ] || continue
    echo "== factory ($set)"
    SF_STOP_AT="$(stop_at factory)" node bin/factory.mjs "$W/$set" $pub --evals "$STATE/evals" "${C[@]}"; rc=$?
    [ "$rc" = 0 ] || { ok=false; echo "factory ($set) failed: exit $rc"; }
  done
else
  echo "== stopped: $(get reason) (spent $(get spentUsd) of $(get capUsd) USD this month)"
fi

# BA/PM review of the company catalog (rule criteria, 0 USD; docs/skill-review.md): verdicts into catalog/ of the state branch.
if [ -s "$STATE/catalog/catalog.jsonl" ]; then
  echo "== review"
  node bin/bapm-review.mjs --catalog "$STATE/catalog" --token "$tok/github-token" || { ok=false; echo "review failed"; }
else
  echo "== review: skipped, no catalog on the state branch yet (run sf_catalog)"
fi

if [ "$(get run)" = true ] && [ -s "$STATE/catalog/catalog.jsonl" ]; then
  echo "== evals"
  SF_STOP_AT="$(stop_at evals)" node bin/eval-skills.mjs --catalog "$STATE/catalog" --evals "$STATE/evals" --report "$W/evals/eval-report.json" --state "$STATE" --record \
    --token "$tok/github-token" || { ok=false; echo "evals failed"; }
fi

echo "== account ($(( ($(date +%s) - T0) / 60 )) min since start)"
node bin/nightly.mjs account --state "$STATE" --reports "$W" --mode "$eff" --ok "$ok" || ok=false
git -C "$STATE" add -A
if ! git -C "$STATE" diff --cached --quiet; then
  git -C "$STATE" -c user.name=skill-factory-bot -c user.email=skill-factory-bot@users.noreply.github.com \
    commit -q -m "state: sf_nightly $MODE ($eff) $(date -u +%Y-%m-%dT%H:%MZ)"
  git_as "$tok/github-write-token" -C "$STATE" push -q origin HEAD:refs/heads/state || { ok=false; echo "state push failed" >&2; }
fi
[ "$ok" = true ]
