#!/usr/bin/env python3
"""Hourly retro check: is every Open-Games game's merged work actually live?

For each game, compares the newest commit on origin main touching games/<slug>/ with the newest successful
publish in the publish ledger (one JSON line per og-publish.sh attempt, core #1593), and counts failed publishes
since that success. The ledger's own times count, never log file dates: a later append to a log moved them.
Prints one line per game; a game whose main is ahead of its last good publish for more than an hour, or with
2+ failed publishes since, is a P0 (Kevin 2026-11-21: Dusk Helm sat unpublished for a day; the retro must find
AND fix it).  Exit 1 when any game is stale.
"""
import json, os, re, subprocess, sys, time

LEDGER = os.environ.get('OGM_PUBLISH_LEDGER') or os.path.expanduser('~/.local/state/ogm/publishes.ndjson')
OG = os.path.expanduser('~/games/open-games')
# Own ref, not the fetch-head file: og-local-ci fetches PR heads into the same checkout without a lock (#1590).
MAIN_REF = 'refs/remotes/prod-freshness/main'


def sh(*a):
    return subprocess.run(a, capture_output=True, text=True).stdout.strip()


def main():
    # HTTPS + gh credentials, as before: the checkout's origin may be an SSH URL with no key on the host.
    fetch = subprocess.run(['git', '-C', OG, '-c', 'credential.helper=!gh auth git-credential', 'fetch', '-q', '--no-write-fetch-head',
                            'https://github.com/its-everdred/open-games', f'+main:{MAIN_REF}'],
                           capture_output=True, text=True)
    if fetch.returncode:
        # A stale or missing ref would print every game "ok"; fail loudly instead.
        sys.exit(f'P0 prod-freshness: fetch of open-games main failed: {fetch.stderr.strip()}')
    # From the fetched main, not the worktree: og-local-ci may leave the checkout on a PR branch.
    tree = sh('git', '-C', OG, 'ls-tree', '-r', '--name-only', MAIN_REF, '--', 'games').splitlines()
    games = sorted(p.split('/')[1] for p in tree if re.fullmatch(r'games/[^/]+/package\.json', p))
    if not games:
        sys.exit('P0 prod-freshness: no games found on open-games main')
    # (ended, slug, ok) for every ledger line: {"slug","sha","started","ended","exit","build_id"}, times in epoch seconds
    results = []
    try:
        with open(LEDGER, errors='ignore') as f:
            for line in f:
                try:
                    e = json.loads(line)
                    results.append((float(e['ended']), str(e['slug']), int(e['exit']) == 0))
                except (ValueError, KeyError, TypeError):
                    continue   # a torn or hand-edited line must not hide the rest
    except FileNotFoundError:
        pass   # no ledger yet: every game reads "never", which is P0 once main is an hour old
    results.sort()
    stale = 0
    now = time.time()
    for g in games:
        main_ts = int(sh('git', '-C', OG, 'log', '-1', '--format=%ct', MAIN_REF, '--', f'games/{g}') or 0)
        mine = [r for r in results if r[1] == g]
        last_ok = max((r[0] for r in mine if r[2]), default=0)
        fails = sum(1 for r in mine if not r[2] and r[0] > last_ok)
        behind_h = (main_ts - last_ok) / 3600 if main_ts > last_ok else 0
        bad = fails >= 2 or (behind_h > 0 and now - main_ts > 3600)
        stale += bad
        print(f"{'P0 ' if bad else 'ok '}{g}: main {time.strftime('%m-%d %H:%MZ', time.gmtime(main_ts)) if main_ts else '-'}"
              f", last good publish {time.strftime('%m-%d %H:%MZ', time.gmtime(last_ok)) if last_ok else 'never'}"
              f", failed since {fails}")
    sys.exit(1 if stale else 0)


if __name__ == '__main__':
    main()
