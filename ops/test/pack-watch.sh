#!/usr/bin/env bash
# The weekly pack watch must never fail silently or stop at the agent's word: the runner hands out owned sources a few
# per pass, counts the ones recorded as checked, has a last pass write the report, and raises one attention line when
# a run ends with sources left or no report (core #2384; Codex ran 25 passes on 2026-12-11 without recording one).
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
day=$(date -u +%F)

# A library with three owned sources (artists): alpha, beta, gamma.
for artist in alpha beta gamma; do
  mkdir -p "$scratch/library/packs/$artist-pack"
  printf '{"id": "%s-pack", "vendor": "%s"}\n' "$artist" "$artist" > "$scratch/library/packs/$artist-pack/pack.json"
done

cat > "$scratch/findings.json" <<'JSON'
[
  {"kind":"bundle-sale","artist":"Example Store","title":"Two-pack sale","url":"https://example.com/bundle","price":"$20","licence":"unknown","change":"Two packs discounted together","packs":["Alpha","Beta"],"ends":"2099-12-20"},
  {"kind":"new-pack","artist":"Alpha","title":"Report only","url":"https://example.com/new"}
]
JSON

# Fake agents. A sweep prompt names its sources after "for these owned sources only: "; $<NAME>_DOES says what to do:
# sweep = record those sources and, on the last pass, write the report; skip = run but record nothing; fail; hang.
for name in codex claude; do
  cat > "$scratch/$name" <<SH
#!/usr/bin/env bash
prompt=\${@: -1}
printf '%s\n' "$name" >> "$scratch/calls"
case \${${name^^}_DOES:-fail} in
  sweep)
    if [[ \$prompt == *'owned sources only: '* ]]; then
      sources=\${prompt#*owned sources only: }; sources=\${sources%%.*}
      [[ \$prompt == *"record \$OGM_PACK_WATCH_DIR/state.json --checked"* ]] || exit 4
      cp "$scratch/findings.json" "\$OGM_PACK_WATCH_DIR/$day-findings.json"
      args=(); for s in \$sources; do args+=(--checked "\$s=$day"); done
      python3 -I "$repo/scripts/assets/pack_watch.py" record "\$OGM_PACK_WATCH_DIR/state.json" "\${args[@]}"
      printf 'sweep %s\n' "\$sources" >> "$scratch/calls"
    else
      [[ \$prompt == *"fresh \$OGM_PACK_WATCH_DIR/state.json \$OGM_PACK_WATCH_DIR/$day-findings.json --library $scratch/library"* ]] || exit 4
      python3 -I "$repo/scripts/assets/pack_watch.py" fresh "\$OGM_PACK_WATCH_DIR/state.json" \
        "\$OGM_PACK_WATCH_DIR/$day-findings.json" --library "$scratch/library" > "\$OGM_PACK_WATCH_DIR/selected.json" || exit
      printf 'report\n' > "\$OGM_PACK_WATCH_DIR/$day.md"
    fi ;;
  skip) exit 0 ;;
  hang) sleep 30 ;;
  *) exit 3 ;;
esac
SH
  chmod +x "$scratch/$name"
done

run() {
  local case_dir=$scratch/$1
  shift
  rm -f "$scratch/calls"
  env OGM_REPO="$repo" OGM_PACK_WATCH_DIR="$case_dir" OGM_PACK_WATCH_LIBRARY="$scratch/library" \
    HS_ATTENTION="$case_dir.attention" OGM_PACK_WATCH_BATCH=2 \
    OGM_PACK_WATCH_CODEX="$scratch/codex" OGM_PACK_WATCH_CLAUDE="$scratch/claude" "$@" \
    "$repo/ops/bin/ogm-pack-watch" > "$case_dir.out" 2>&1
}

# Codex sweeps every source two at a time, then a last pass writes the report: Claude never starts.
run ok CODEX_DOES=sweep || fail 'a run that checks every source and writes the report succeeds'
assert_grep "exit=0 pack-watch $day (codex, pass 3)" "$scratch/ok.out"
assert_eq "$(printf 'codex\nsweep alpha beta\ncodex\nsweep gamma\ncodex')" "$(cat "$scratch/calls")" \
  'each pass gets the next unchecked sources, then the finish pass'
[[ ! -e $scratch/ok.attention ]] || fail 'a good run raises no attention'
assert_grep 'Two-pack sale' "$scratch/ok/selected.json"
assert_not_grep 'Report only' "$scratch/ok/selected.json"

# Codex runs but records nothing (a silent no-op): Claude redoes it, isolated from the user's plugins and MCP.
run fallback CODEX_DOES=skip CLAUDE_DOES=sweep || fail 'Claude finishes the run when Codex checks nothing'
assert_grep "exit=0 pack-watch $day (claude, pass 3)" "$scratch/fallback.out"

# Neither agent checks a source: the unit fails and the Executor's inbox gets one line naming the log.
if run failed CODEX_DOES=fail CLAUDE_DOES=skip; then fail 'a run that checks nothing must fail'; fi
assert_eq 1 "$(wc -l < "$scratch/failed.attention")" 'one attention line per failed run'
assert_grep "pack-watch $day failed: no agent checked a source" "$scratch/failed.attention"
assert_grep "$scratch/failed/$day.log" "$scratch/failed.attention"
assert_grep 'exit=3 codex' "$scratch/failed/$day.log"

# An agent that checks some sources and then stalls owns the run: it fails loud with the count left, and Claude does
# not start over.
cat > "$scratch/once" <<SH
#!/usr/bin/env bash
[[ -e "$scratch/once.done" ]] && exit 0
touch "$scratch/once.done"; CODEX_DOES=sweep exec "$scratch/codex" "\$@"
SH
chmod +x "$scratch/once"
if run stalled OGM_PACK_WATCH_CODEX="$scratch/once"; then fail 'a sweep with sources left must fail'; fi
assert_grep "pack-watch $day incomplete (codex): 1 sources unchecked" "$scratch/stalled.attention"
assert_not_grep claude "$scratch/calls"

# Every source checked but the finish pass writes no report (or an earlier one is left): the run fails.
mkdir -p "$scratch/stale" && printf 'old\n' > "$scratch/stale/$day.md" && touch -d '1 hour ago' "$scratch/stale/$day.md"
printf '{"sources": {"alpha": "%s", "beta": "%s", "gamma": "%s"}}\n' "$day" "$day" "$day" > "$scratch/stale/state.json"
if run stale CODEX_DOES=skip; then fail 'an old report must not pass a run that wrote none'; fi
assert_grep "every source checked but no report written" "$scratch/stale.attention"

# A hung agent is cut off so the fallback and the attention line still happen inside the unit's time limit.
run hung OGM_PACK_WATCH_TIMEOUT=1 CODEX_DOES=hang CLAUDE_DOES=sweep || fail 'Claude runs after a hung Codex'
assert_grep 'exit=124 codex' "$scratch/hung/$day.log"
echo 'pack-watch: ok'
