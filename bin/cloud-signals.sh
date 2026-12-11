#!/usr/bin/env bash
# sf_signals on Harness Cloud (docs/signals.md; user's choices ha26, ha28, ha33 of 11/12):
#   check  bin/signals.mjs check: the whole payload is refused on the first thing wrong, before any token exists.
#   store  mode write only: a publish App token for skill-factory alone (contents:write, revoked on exit), then
#          bin/signals.mjs store: the changed files go to the branch data/signals in one commit, plain push.
# Env: SF_MODE dry|write, SF_PAYLOAD (base64url, only ever read from the environment), SF_PUBLISH_KEY (write).
# Exit 0 done or nothing new, 1 refused or failed.
set -u
MODE="${SF_MODE:-dry}"
case "$MODE" in dry|write) ;; *) echo "SF_MODE must be dry or write" >&2; exit 2 ;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
rm -f "$HOME/.netrc"
git config --local --unset-all 'http.https://github.com/.extraheader' || true

echo "== check"
node bin/signals.mjs check || exit 1
[ "$MODE" = write ] || { echo "mode dry: nothing stored"; exit 0; }

echo "== store"
owner="$(node -p 'require("./config/factory.json").owner')"
pub_app="$(node -p 'require("./infra/account.json").github.publishAppId || ""')"
[ -n "$pub_app" ] || { echo "App id missing in infra/account.json" >&2; exit 1; }
W="$(mktemp -d)"
chmod 700 "$W"
revoke() {
  [ -s "$1" ] || return 0
  node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8").trim();fetch("https://api.github.com/installation/token",{method:"DELETE",headers:{Authorization:"Bearer "+t,Accept:"application/vnd.github+json"}}).then(r=>console.log("token revoked: HTTP "+r.status),e=>console.log("revoke failed: "+e.message))' "$1"
  rm -f "$1"
}
trap 'revoke "$W/write-token"' EXIT
node bin/app-token.mjs --app-id "$pub_app" --owner "$owner" --repos skill-factory --permissions contents:write \
  --key-env SF_PUBLISH_KEY --out "$W/write-token" || exit 1
unset SF_PUBLISH_KEY
cat > "$W/askpass.sh" <<'EOF'
#!/bin/sh
case "$1" in
  Username*) printf '%s\n' x-access-token ;;
  *) tr -d '\r\n' < "$TOKEN_FILE" ;;
esac
EOF
chmod 700 "$W/askpass.sh"
GIT_ASKPASS="$W/askpass.sh" TOKEN_FILE="$W/write-token" \
  node bin/signals.mjs store --remote "https://github.com/$owner/skill-factory.git" --work "$W/git"
