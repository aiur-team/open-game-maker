# Sourced by publish-check.sh after creating the isolated test directories.
# Apply the production patch to a portable snapshot of the live executor.
cp "$root"/ops/test/fixtures/affected-games/*.sh "$executor/"
patch --batch --fuzz=0 -p0 -d "$executor" < "$root/ops/patches/og-affected-games.patch" > /dev/null
patch --batch --fuzz=0 -p0 -d "$executor" < "$root/ops/test/fixtures/publish-check/host-drift.patch" > /dev/null
patch --batch --fuzz=0 -p0 -d "$executor" < "$root/ops/patches/og-publish-check.patch" > /dev/null
cp "$root/ops/patches/og-affected-games.ts" "$executor/"
cp "$root/ops/patches/og-release-check.sh" "$executor/"
python3 - "$executor/og-local-ci.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
p.write_text(p.read_text().replace('/tmp/og-ci-', '${TMPDIR:-/tmp}/og-ci-'))
PY
python3 - "$executor/og-batch.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
text = p.read_text().replace('U=https://github.com/its-everdred/Open-Games', 'U="$OG_TEST_REMOTE"')
text = text.replace('rm -rf "$T" /tmp/og-ci-"$ID"-*', 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$T"')
text = text.replace('/tmp/og-batch-', '${TMPDIR:-/tmp}/og-batch-').replace('/tmp/og-ci-', '${TMPDIR:-/tmp}/og-ci-')
p.write_text(text)
PY
python3 - "$executor/og-merge.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
p.write_text(p.read_text().replace('U=https://github.com/its-everdred/Open-Games', 'U="$OG_TEST_REMOTE"'))
PY
cp "$root/ops/patches/og-publish-parallel.sh" "$executor/"
# Keep the installed guard calls in the fixture scripts. Their own behavior
# is covered separately; the publish check uses the real CLI throughout.
cat > "$executor/og-release-note-guard.sh" <<'SH'
#!/usr/bin/env bash
printf 'release-note %s\n' "$4" >> "$CALLS"
exit "${RELEASE_NOTE_STATUS:-0}"
SH
cat > "$executor/og-review-media-guard.sh" <<'SH'
#!/usr/bin/env bash
exit 0
SH
cat > "$executor/og-design-parity.sh" <<'SH'
#!/usr/bin/env bash
printf 'parity %s prs=%s\n' "$3" "${OG_CI_PRS:-}" >> "$CALLS"
SH
REAL_NODE=$(command -v node)
export REAL_NODE
cat > "$tmp/bin/node" <<'SH'
#!/usr/bin/env bash
if [ "${2:-}" = check ] && [ "${3:-}" = approved-state ]; then
  printf 'approved-state %s\n' "${5:-}" >> "$CALLS"
  exit 0
fi
exec "$REAL_NODE" "$@"
SH
