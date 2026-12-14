#!/usr/bin/env bash
# Game-scoped core bumps (#2086): a request names its games, and a whole-fleet bump leaves held games on their pins.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/core-games.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
CORE=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

# --- og-core-bump.sh against a fake open-games checkout ---
E="$scratch/executor" OG="$scratch/open-games"
mkdir -p "$E" "$OG/scripts" "$OG/vendor"
cp "$root/ops/patches/og-core-bump.sh" "$E/og-core-bump.sh"
for g in blobs dusk-helm goblin-cellar; do mkdir -p "$OG/games/$g"; printf '{"name":"%s","pin":"old"}\n' "$g" > "$OG/games/$g/package.json"; done
printf '{"core":{"sha":"old"}}\n' > "$OG/vendor/core.json"
printf 'lock\n' > "$OG/pnpm-lock.yaml"; printf 'packages: []\n' > "$OG/pnpm-workspace.yaml"
cat > "$OG/scripts/bump-core.sh" <<'SCRIPT'
#!/usr/bin/env bash
[ "$1" = --vendor-only ] || exit 9
mkdir -p "vendor/core/${2:0:12}"; printf '{"core":{"sha":"%s"}}\n' "$2" > "vendor/core/${2:0:12}/core.json"
SCRIPT
cat > "$OG/scripts/core-use.sh" <<'SCRIPT'
#!/usr/bin/env bash
[ "$1" = "${FAIL_GAME:-}" ] && { printf 'broken\n' > pnpm-lock.yaml; exit 1; }
printf '{"name":"%s","pin":"%s"}\n' "$1" "$2" > "games/$1/package.json"
SCRIPT
cat > "$OG/scripts/core-affected.mjs" <<'SCRIPT'
if (process.argv[2] !== process.env.STACK || process.argv[4] !== process.cwd()) process.exit(3);
console.log('moved\tblobs\nmoved\tdusk-helm\nkept\tgoblin-cellar');
SCRIPT
chmod +x "$OG/scripts/"*.sh "$E/og-core-bump.sh"
cp -a "$OG" "$scratch/og-base"
reset() { rm -rf "$OG"; cp -a "$scratch/og-base" "$OG"; }
export STACK="$scratch/stack"
pin() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).pin)' "$OG/games/$1/package.json"; }

# A named game moves alone.
(cd "$OG" && "$E/og-core-bump.sh" "$CORE" blobs) > "$scratch/out"
[[ "$(cat "$scratch/out")" == $'moved\tblobs\nkept\tdusk-helm\nkept\tgoblin-cellar\nkept\t.' ]]
[[ $(pin blobs) == "$CORE" && $(pin dusk-helm) == old && $(pin goblin-cellar) == old ]]
grep -q "\"sha\": \"$CORE\"" "$OG/vendor/core.json"
reset

# A whole-fleet bump moves the affected games except the held ones.
printf '# held until Monday\ndusk-helm\n' > "$E/held-games.txt"
(cd "$OG" && "$E/og-core-bump.sh" "$CORE") > "$scratch/out"
[[ "$(cat "$scratch/out")" == $'moved\tblobs\nkept\tdusk-helm\nkept\tgoblin-cellar\nkept\t.' ]]
[[ $(pin blobs) == "$CORE" && $(pin dusk-helm) == old ]]
reset
rm "$E/held-games.txt"
(cd "$OG" && "$E/og-core-bump.sh" "$CORE") > "$scratch/out"
[[ $(pin dusk-helm) == "$CORE" ]]
reset

# An unknown game or a failed move changes nothing.
if (cd "$OG" && "$E/og-core-bump.sh" "$CORE" nope) > /dev/null 2>&1; then exit 1; fi
if (cd "$OG" && FAIL_GAME=goblin-cellar "$E/og-core-bump.sh" "$CORE" blobs goblin-cellar) > /dev/null 2>&1; then exit 1; fi
# The vendored set may stay, as bump-core.sh leaves it; every pin and the lockfile are restored.
diff -r -x core "$scratch/og-base" "$OG"

# --- core-bump-request.sh ---
cp "$root/ops/patches/core-bump-request.sh" "$E/core-bump-request.sh"
req() { "$E/core-bump-request.sh" "$@" && cat "$E/.core-bump-request" && "$E/core-bump-request.sh" --cancel; }
[[ $(req 1873) =~ ^main\ 1873\ requested\ by\ ticket\ \#1873\ at ]]
[[ $(req 1873 "$CORE" --game blobs --game blobs) =~ ^$CORE\ 1873\ games=blobs\ requested\ by ]]
[[ $(req 1873 --game restorebound --game blobs) =~ ^main\ 1873\ games=blobs,restorebound\  ]]
gh() {
  [[ "$*" == *'issue view 1401 -R its-everdred/open-games'* ]] || return 1
  printf 'agent:done\ngame:blobs\n'
}
export -f gh
[[ $(req open-games#1401) =~ ^main\ 1401\ games=blobs\ requested\ by\ ticket\ open-games#1401\  ]]
[[ $(req open-games#1401 --game dusk-helm) =~ ^main\ 1401\ games=dusk-helm\  ]]
if "$E/core-bump-request.sh" open-games#1402 2>/dev/null; then exit 1; fi
if "$E/core-bump-request.sh" 1873 --game 'Bad Slug' 2>/dev/null; then exit 1; fi
if "$E/core-bump-request.sh" 1873 --game 2>/dev/null; then exit 1; fi
[[ ! -e "$E/.core-bump-request" ]]

# --- auto-update.sh passes the request's games to og-core-bump.sh ---
cp "$root/ops/test/fixtures/core-bump/auto-update.sh" "$scratch/auto-update.sh"
patch --batch --fuzz=0 -s "$scratch/auto-update.sh" < "$root/ops/patches/ogm-auto-update-core-request.patch"
patch --batch --fuzz=0 -s "$scratch/auto-update.sh" < "$root/ops/patches/ogm-auto-update-core-games.patch"
export E LOG="$scratch/log" OG_FIXTURE="$scratch/og-fixture"
mkdir -p "$OG_FIXTURE/scripts" "$scratch/home"
printf '#!/bin/sh\n' > "$OG_FIXTURE/scripts/bump-core.sh"; chmod +x "$OG_FIXTURE/scripts/bump-core.sh"
sed -i "s|/fixture/open-games|$OG_FIXTURE|g; s|/fixture/executor|$E|g; s|\$HOME/.cache|$scratch/home/.cache|g" "$scratch/auto-update.sh"
bash -n "$scratch/auto-update.sh"
printf '#!/usr/bin/env bash\nprintf "%%s|" "$STACK" "$@" >> "$E/bump-args"; printf "\\n" >> "$E/bump-args"\n' > "$E/og-core-bump.sh"
cat > "$scratch/run.sh" <<'SCRIPT'
#!/usr/bin/env bash
set -uo pipefail
GH=() DRY=0
log() { printf '%s\n' "$*" >> "$LOG"; }
git() {
  case " $* " in
    *' rev-parse '*) printf '%s\n' "$CORE";;
    *' show refs/remotes/bump-base/main:vendor/core.json '*)
      node -e 'const names = ["@gm/sdk", "@gm/pack-kaykit", "@gm/pack-smallscaleint", ..."aiur-client asset-cards asset-measure asset-previews blob-store config contracts design-log game-repo-template gm-cli gm-verify iframe-bridge".split(" ").map(x => "@ogm/" + x)]; console.log(JSON.stringify({core: {sha: "a".repeat(40), packages: Object.fromEntries(names.map(x => [x, {}]))}}));';;
    *' show '*'/package.json '*) path=${*: -1}; path=${path#*:}; path=${path%/package.json}; name=${path##*/}
      case "$path" in packages/sdk) name=@gm/sdk;; packages/pack-adapters/*) name=@gm/pack-$name;; *) name=@ogm/$name;; esac
      printf '{"name": "%s"}\n' "$name";;
    *' diff --quiet '*) return 1;;
    *' diff '*) return 0;;
    *) return 0;;
  esac
}
gh() { return 0; }
flock() { command flock "$@"; }
export -f git
source "$1"
exec 7>"$E/checkout.lock"
_bump_open_games || :
SCRIPT
export CORE STACK
"$E/core-bump-request.sh" 1401 --game blobs --game dusk-helm
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ "$(cat "$E/bump-args")" == "$STACK|$CORE|blobs|dusk-helm|" ]]
grep -q "bump to ${CORE:0:9} moves blobs dusk-helm" "$LOG"
"$E/core-bump-request.sh" --cancel; rm "$E/bump-args"
"$E/core-bump-request.sh" 1334
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ "$(cat "$E/bump-args")" == "$STACK|$CORE|" ]]
grep -q 'moves every affected game except held ones' "$LOG"
printf 'core bump games: PASS\n'
