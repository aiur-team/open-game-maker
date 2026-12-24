#!/usr/bin/env bash
# A check by hand (#3638) lets a deploy pass one unchecked item of one version. It must not carry over to another
# version, cover a failed item or another item, or survive a changed proof.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
bin=$test_dir/../bin
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export OGM_QA_ROOT=$scratch/qa OGM_QA_ORIGIN=$scratch/origin OGM_TEST_SERVED=$scratch/served
sha=$(printf 'a%.0s' {1..40})
next=$(printf 'b%.0s' {1..40})
mkdir "$scratch/path"
printf '#!/usr/bin/env bash\n[[ $1 == --preview ]] && printf "https://preview.example.test\\n"\n' > "$OGM_QA_ORIGIN"
printf '#!/usr/bin/env bash\nprintf "{\\"sha\\":\\"%%s\\"}\\n" "$(cat "$OGM_TEST_SERVED")"\n' > "$scratch/path/curl"
chmod +x "$OGM_QA_ORIGIN" "$scratch/path/curl"
export PATH=$scratch/path:$PATH
printf 'a picture\n' > "$scratch/proof.PNG"

report() {
  mkdir -p "$OGM_QA_ROOT/mvp/${1:0:12}"
  { printf '# MVP preview check\n\nPreview `%s`, checks from `x`.\n\n' "$1"; cat; } > "$OGM_QA_ROOT/mvp/${1:0:12}/report.md"
}
record() { "$bin/ogm-qa-hand-record" "$@" > "$scratch/out" 2>&1; }
# The gate as the deploy commands use it.
gate() {
  bash -uo pipefail -c 'qa_root=$OGM_QA_ROOT; say() { printf "%s\n" "$*"; }; source "$1"; staged "$2"' _ \
    "$bin/deploy-checks.sh" "$1" > "$scratch/gate" 2>&1
}

printf '%s\n' "$sha" > "$OGM_TEST_SERVED"
for version in "$sha" "$next"; do
  printf -- '- pass session: -\n- unchecked chat-executor: owner only\n- unchecked create-edit-play: -\n- pass voice-executor: -\n' |
    report "$version"
done

if gate "$sha"; then fail 'an unchecked item without a record must stop the deploy'; fi
assert_grep 'MVP item chat-executor needs a check by hand' "$scratch/gate"

if record "$sha" chat-executor --by '  ' --proof "$scratch/proof.PNG"; then fail 'a record needs a name'; fi
if record "$sha" chat-executor --by Tester --proof "$scratch/missing.png"; then fail 'a record needs a proof'; fi
if record "$sha" catalogue --by Tester --proof "$scratch/proof.PNG"; then fail 'an item with a check of its own took a record'; fi
if record "$sha" voice-executor --by Tester --proof "$scratch/proof.PNG"; then fail 'a passed item needs no record'; fi
printf '%s\n' "$next" > "$OGM_TEST_SERVED"
if record "$sha" chat-executor --by Tester --proof "$scratch/proof.PNG"; then fail 'the preview served another version'; fi
if gate "$sha"; then fail 'a refused record must not open the gate'; fi

printf '%s\n' "$sha" > "$OGM_TEST_SERVED"
record "$sha" chat-executor --by Tester --proof "$scratch/proof.PNG" || fail "$(cat "$scratch/out")"
hand=$OGM_QA_ROOT/mvp/${sha:0:12}/hand
assert_eq 600 "$(stat -c %a "$hand/chat-executor.json")" 'the record is private'
assert_eq 600 "$(stat -c %a "$hand/chat-executor-proof.PNG")" 'the proof is private'
gate "$sha" || fail "$(cat "$scratch/gate")"
assert_grep 'MVP item chat-executor was checked by hand by Tester at 20' "$scratch/gate"

# The next version starts without it, also when somebody copies the folder over.
if gate "$next"; then fail 'the record carried over to the next version'; fi
cp -r "$hand" "$OGM_QA_ROOT/mvp/${next:0:12}/hand"
if gate "$next"; then fail 'a copied record opened the gate'; fi

printf 'another picture\n' > "$hand/chat-executor-proof.PNG"
if gate "$sha"; then fail 'the proof changed after the record'; fi
rm "$hand/chat-executor-proof.PNG"
if gate "$sha"; then fail 'the proof is gone'; fi

# It never covers a failure, or an item that has a check.
record "$sha" chat-executor --by Tester --proof "$scratch/proof.PNG" || fail "$(cat "$scratch/out")"
printf -- '- pass session: -\n- fail chat-executor: broken\n' | report "$sha"
if gate "$sha"; then fail 'a record covered a failed item'; fi
if record "$sha" chat-executor --by Tester --proof "$scratch/proof.PNG"; then fail 'a failed item took a record'; fi
printf -- '- pass session: -\n- unchecked catalogue: timed out\n' | report "$sha"
jq '.item = "catalogue"' "$hand/chat-executor.json" > "$hand/catalogue.json"
if gate "$sha"; then fail 'a hand-made record covered an item with a check'; fi

printf 'qa-hand-record: ok\n'
