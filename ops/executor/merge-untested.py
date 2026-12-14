#!/usr/bin/env python3
"""Flag open-games main merges that skipped the host merge path's local CI (core #2240).

open-games has no branch protection and its hosted Actions fail on billing, so og-batch.sh / og-merge.sh are the only
thing that runs a game's tests before main. This lists the PRs merged into main in the last MERGE_UNTESTED_WINDOW_S
(default 24 h) and flags each one whose merged head has no local-CI pass record in the Executor folder:

- og-batch.sh: a section of og-merge-<pr>.log that starts `== <iso> og-batch <id>: PR #<pr> at <head9>, ...` and holds a
  `-- CI set <k> [<prs>]: exit 0` line whose set names the PR (og-batch merges only PRs of a green set).
- og-merge.sh: og-merge-<pr>.log holds `exit=0 og-ci <pr>` and `.og-ci-<pr>.sha` (the head og-local-ci tested, the
  only one og-merge.sh merges) is the merged head.

Flag = one `MERGE-UNTESTED #<pr> <head9>` line, printed every pass while the merge is in the window and written to the
Executor inbox once per PR. Run by reconcile-deploys.py on its timer; `--dry-run` writes no inbox line and no state.

A pass after the timer was down for longer than the window reaches back to the last good listing (up to 30 days).

Env: OGM_EXECUTOR (dir with the og-merge logs), OGM_RECONCILE_INBOX (inbox file), OGM_MERGE_UNTESTED_STATE (last good
listing and reported PRs), MERGE_UNTESTED_WINDOW_S. Lists PRs with `gh api` (REST).
"""
import calendar, json, os, re, subprocess, sys, time

HOME = os.path.expanduser('~')
REPO = 'its-everdred/open-games'
EXEC = os.environ.get('OGM_EXECUTOR') or f'{HOME}/.aiur/repo/its-everdred/open-game-maker-2000/executor'
INBOX = os.environ.get('OGM_RECONCILE_INBOX', '')
STATE = os.environ.get('OGM_MERGE_UNTESTED_STATE') or f'{HOME}/.local/state/ogm/merge-untested.json'
WINDOW = int(os.environ.get('MERGE_UNTESTED_WINDOW_S', str(24 * 3600)))
KEEP = 30 * 24 * 3600   # forget a reported PR after this long (it left the window long before)


def iso(s):
    return calendar.timegm(time.strptime(s, '%Y-%m-%dT%H:%M:%SZ')) if s else 0.0


def merged_prs(since):
    """PRs merged into main at or after `since`, newest updates first. Raises on a gh failure."""
    out = []
    for page in range(1, 11):
        r = subprocess.run(['gh', 'api', f'repos/{REPO}/pulls?state=closed&base=main&sort=updated&direction=desc'
                            f'&per_page=100&page={page}'], capture_output=True, text=True, timeout=120)
        if r.returncode:
            raise RuntimeError(r.stderr.strip() or f'gh exit {r.returncode}')
        prs = json.loads(r.stdout or '[]')
        out += [p for p in prs if p.get('merged_at') and iso(p['merged_at']) >= since]
        # Sorted by update time, and a merge updates the PR: past the window, nothing older can have merged in it.
        if len(prs) < 100 or iso(prs[-1].get('updated_at')) < since:
            return out
    raise RuntimeError('over 1000 closed PRs updated in the window; the list would be cut short')


def tested(pr, head):
    """True when the Executor folder records a green local-CI run of this PR at this head."""
    try:
        log = open(os.path.join(EXEC, f'og-merge-{pr}.log'), errors='replace').read()
    except OSError:
        return False
    # og-batch: green CI set containing the PR, inside the section for this head.
    # Split on og-batch's own headers: og-local-ci's output in a section has "== <game> <step>" lines too.
    for sec in re.split(r'^== (?=\S+Z og-batch )', log, flags=re.M)[1:]:
        m = re.match(r'\S+ og-batch \S+: PR #(\d+) at ([0-9a-f]+),', sec)
        if not m or m.group(1) != str(pr) or not head.startswith(m.group(2)):
            continue
        for s in re.findall(r'^-- CI set \S+ \[([^\]]*)\]: exit 0$', sec, re.M):
            if str(pr) in s.split():
                return True
    # og-merge: its last og-local-ci run exited 0, at the head that run wrote down (og-merge.sh merges only that head;
    # og-local-ci writes the sha before testing, so an earlier green run does not count for a later red one).
    runs = re.findall(rf'^exit=(\d+) og-ci {pr}$', log, re.M)
    if runs and runs[-1] == '0':
        try:
            return open(os.path.join(EXEC, f'.og-ci-{pr}.sha')).read().strip() == head
        except OSError:
            return False
    return False


def main():
    dry = '--dry-run' in sys.argv[1:]
    now = time.time()
    try:
        old = json.load(open(STATE))
    except (OSError, ValueError):
        old = {}
    old = old if isinstance(old, dict) else {}
    reported = old.get('reported')
    reported = {k: v for k, v in (reported if isinstance(reported, dict) else {}).items()
                if isinstance(v, dict) and isinstance(v.get('at'), (int, float)) and now - v['at'] < KEEP}
    checked = old.get('checked')
    # Reach back to the last good listing when the timer was down longer than the window (up to KEEP).
    since = now - WINDOW
    if isinstance(checked, (int, float)):
        since = max(min(since, checked - 3600), now - KEEP)
    try:
        prs = merged_prs(since)
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as e:
        sys.exit(f'MERGE-UNTESTED-ERROR listing merged open-games PRs failed: {e}')
    state = {'checked': now, 'reported': reported}
    for p in sorted(prs, key=lambda p: p['number']):
        n, head = p['number'], p['head']['sha']
        if tested(n, head):
            continue
        line = f'MERGE-UNTESTED #{n} {head[:9]}'
        print(line)
        if str(n) not in reported and INBOX and not dry:
            with open(INBOX, 'a') as f:
                f.write(f'- {time.strftime("%H:%MZ", time.gmtime())} {line} (merged {p["merged_at"]} with no local-CI '
                        f'pass at that head in executor/og-merge-{n}.log; not merged by og-batch or og-merge)\n')
            reported[str(n)] = {'sha': head, 'at': now}
    if not dry:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        tmp = STATE + '.tmp'
        with open(tmp, 'w') as f:
            json.dump(state, f)
        os.replace(tmp, STATE)


if __name__ == '__main__':
    main()
