#!/usr/bin/env python3
"""Deterministic unstick pass for the OGM aiur fleets (core its-everdred/open-game-maker, games its-everdred/open-games).

Kevin 2026-12-01 approved this stopgap: "it feels like almost every ticket for the last few weeks has stuck ... instead of
just manually checking and moving". It automates the manual ledger sweeps of 2026-12-01 (scratchpad ledger-sweep.md).
Retire it when aiur ships the ledger and auto-recovery (aiur-team/aiur#8394). No LLM calls. Runs from ogm-unstick.timer.

Rules, on open agent:queued tickets without hold:*, agent:paused or agent:parked (one action per ticket per run; each rule
at most once per ticket per hour, keys in unstick.done):
 1 agent:error / agent:ci-red idle >= 20 min: core only, update-branch when main is green and the PR's required run is
   older than main's green run or was cancelled; then label -> agent:rework and `aiur-main rework` naming the failing job.
 2 agent:human-review + draft PR whose head checks are all complete with no failure: `gh pr ready`.
 3 agent:human-review idle >= 45 min, PR merged (no open PR), no open Command: rework "post your review round".
 4 agent:human-review idle >= 60 min, no open or merged PR, no open Command: rework "finish and open a PR".
 5 3+ "no-op turn limit" comments in 24 h: error/in-progress -> rework, then executor/fresh-thread.sh once a day.
 6 agent:todo idle >= 120 min, no open blocker, no live agent: `--todo`; a "kept 1 in flight" answer without an
   agent:in-progress label is an orphaned claim, logged for the Executor once a day after 30 min.
 7 any other STUCK line from scripts/meta/ticket-ledger.py: one line in the scratchpad aiur-replies.md.
Never closes or deletes anything. Never runs against aiur instance 5c1b32aea9 (only the two checkouts below).
--dry-run prints the actions and writes nothing.
"""
import json, os, re, subprocess, sys, time
from datetime import datetime, timezone

DRY = '--dry-run' in sys.argv
HOME = os.path.expanduser('~')
EXE = f'{HOME}/.aiur/repo/its-everdred/open-game-maker-2000/executor'
DONE = f'{EXE}/unstick.done'
LOG = f'{HOME}/.local/state/ogm/unstick.log'
REPLIES = '/tmp/claude-1001/-home-orangekid-games-open-game-maker-2000/40d2abe5-45a7-495a-93b5-3fd7c6705d68/scratchpad/aiur-replies.md'
LEDGER = f'{HOME}/games/open-game-maker-2000/scripts/meta/ticket-ledger.py'
REPOS = {  # repo -> (short, checkout that aiur-main runs from)
    'its-everdred/open-game-maker': ('core', f'{HOME}/games/open-game-maker-2000'),
    'its-everdred/open-games': ('og', f'{HOME}/games/open-games'),
}
ENV = {**os.environ, 'AIUR_CONTROL_RPC_TIMEOUT_SECONDS': '90'}
BAD = ('failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale')
NOW = time.time()
acted = set()  # (short, n) acted on in this run


def sh(args, cwd=None, timeout=150):
    try:
        r = subprocess.run(args, cwd=cwd, env=ENV, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return 124, '', 'timeout'


def gh_json(args, default=None):
    rc, out, _ = sh(['gh'] + args)
    try:
        return json.loads(out) if rc == 0 else default
    except ValueError:
        return default


def ts(iso):
    return datetime.fromisoformat(iso.replace('Z', '+00:00')).timestamp() if iso else 0


def stamp():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%MZ')


def log(line):
    print(('DRY ' if DRY else '') + line)
    if not DRY:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, 'a') as f:
            f.write(f'{stamp()} {line}\n')


# State: "<key> <epoch>" lines; a key is "<rule>:<short>#<n>". Lines older than 2 days are dropped.
state = {}
if os.path.exists(DONE):
    for l in open(DONE):
        p = l.split()
        if len(p) == 2 and NOW - float(p[1]) < 2 * 86400:
            state[p[0]] = float(p[1])


def due(key, every=3600):
    return NOW - state.get(key, 0) >= every


def mark(key):
    if not DRY:
        state[key] = NOW


def replies(line):
    print(('DRY ' if DRY else '') + 'replies: ' + line)
    if not DRY:
        with open(REPLIES, 'a') as f:
            f.write(f"- {datetime.now(timezone.utc).strftime('%H:%MZ')} unstick: {line}\n")


def aiur(cwd, *args):
    if DRY:
        return 0, '', ''
    return sh(['aiur-main', *args], cwd=cwd)


def relabel(repo, n, remove, add='agent:rework'):
    args = ['issue', 'edit', str(n), '-R', repo, '--add-label', add]
    for l in remove:
        args += ['--remove-label', l]
    if not DRY:
        sh(['gh'] + args)


def rework(repo, short, cwd, n, reason):
    rc, out, err = aiur(cwd, 'rework', str(n), '--reason', reason)
    log(f"{short}#{n} rework rc={rc} reason={reason!r}" + (f" err={(err or out).strip()[:160]!r}" if rc else ''))


def requeue_todo(repo, short, cwd, n, reason):
    """No open PR: requeue as agent:todo (a rework turn needs a PR); the reason goes in as a ticket comment."""
    if not DRY:
        sh(['gh', 'issue', 'comment', str(n), '-R', repo, '--body', f'Executor (unstick): {reason}'])
        sh(['gh', 'issue', 'edit', str(n), '-R', repo, '--remove-label', 'agent:human-review', '--remove-label', 'agent:rework'])
    rc, out, err = aiur(cwd, '--todo', str(n))
    # Also message it: the worker thread reads operator messages, not new issue comments, so core#1334 got this
    # comment twice (17:31Z, 18:32Z) and stayed in human-review 89 min (2026-12-04 ops c28; decide.sh does the same).
    aiur(cwd, 'message', str(n), f'Executor (unstick): {reason}')
    log(f"{short}#{n} todo rc={rc} reason={reason!r}" + (f" err={(err or out).strip()[:160]!r}" if rc else ''))
    if rc and not DRY:
        # A refused --todo ("queued 0 ticket(s)") left og#1012/#1390 with no state label at all (2026-12-04 c24): put it back.
        sh(['gh', 'issue', 'edit', str(n), '-R', repo, '--add-label', 'agent:human-review'])
        log(f"{short}#{n} todo refused: agent:human-review restored")
        # aiur refuses --todo for a merged PR whose last turn changed nothing, so og#1404 and core#1334 never got the
        # turn that posts their round (2026-12-04 c29). `rework --reason` resumes the worker (decide.sh's path).
        rework(repo, short, cwd, n, reason)


def label_age_min(repo, n, label, fallback):
    """Minutes since <label> was last applied (the ledger's measure: comments move updatedAt, not the state)."""
    rc, out, _ = sh(['gh', 'api', '--paginate', f'repos/{repo}/issues/{n}/events?per_page=100',
                     '-q', f'[.[]|select(.event=="labeled" and .label.name=="{label}")|.created_at]|last'])
    hits = [x for x in out.split() if x != 'null']
    return (NOW - ts(hits[-1] if hits else fallback)) / 60


def relay_carded(repo, n, merged_at):
    """The relay posts 'Executor (relay): your round is on Kevin's review page' when it cards a round with no Command.
    Rule 3 requeued og#1390/#1342/#1391 minutes after such cards (2026-12-04 c24), spending turns on rounds Kevin already had."""
    cs = gh_json(['issue', 'view', str(n), '-R', repo, '--json', 'comments'], {}) or {}
    if not merged_at:
        return False
    since = ts(merged_at)
    return any(c.get('body', '').startswith("Executor (relay): your round is on Kevin's review page") and ts(c['createdAt']) >= since
               for c in cs.get('comments', []))


def open_blockers(repo, n):
    rc, out, _ = sh(['gh', 'api', f'repos/{repo}/issues/{n}/dependencies/blocked_by',
                     '-q', '[.[]|select(.state=="open")|.number]|map(tostring)|join(",")'])
    return out.strip()


def checks(repo, sha):
    d = gh_json(['api', f'repos/{repo}/commits/{sha}/check-runs?per_page=100'], {}) or {}
    return d.get('check_runs', [])


main_green_at = None  # createdAt of core main's latest completed ci run, when it succeeded
runs = gh_json(['run', 'list', '-R', 'its-everdred/open-game-maker', '--branch', 'main', '--workflow', 'ci',
                '--status', 'completed', '--limit', '10', '--json', 'conclusion,createdAt'], []) or []
runs = [r for r in runs if r.get('conclusion') not in ('cancelled', 'skipped')]  # a superseded run says nothing
if runs and runs[0].get('conclusion') == 'success':
    main_green_at = ts(runs[0]['createdAt'])
live_by, skip_by = {}, {}  # short -> tickets with a live agent / with hold, paused or parked (for rule 7)

for repo, (short, cwd) in REPOS.items():
    # Liveness. A stale fleet view (orchestrator unavailable) reports no running agents, so nothing is mutated then.
    # The view flips between fresh and stale every few seconds (2026-12-01), so retry before giving up.
    live, fleet_ok = set(), False
    for attempt in range(4):
        if attempt:
            time.sleep(15)
        rcj, js, _ = sh(['aiur-main', 'agents', '--json'], cwd=cwd)
        rc, plain, _ = sh(['aiur-main', 'agents'], cwd=cwd)
        try:
            live = {str(a.get('identifier')) for a in json.loads(js).get('running', [])}
        except (ValueError, AttributeError):
            continue
        if rc == 0 and rcj == 0 and 'STALE FLEET VIEW' not in plain:
            # .running also lists sessions parked in waiting_for_review; the plain view marks them deactivated.
            live -= {m.group(1) for m in re.finditer(r'^#(\d+) .*\(deactivated\)', plain, re.M)}
            fleet_ok = True
            break
    if not fleet_ok:
        log(f'{short}: fleet view unavailable or stale; no actions on {repo} this run (rule 7 only)')
        continue
    live_by[short] = live

    open_cmd = None  # unknown: rules 3 and 4 are skipped
    for attempt in range(4):
        if attempt:
            time.sleep(15)
        rcc, cout, _ = sh(['aiur-main', 'commands', '--filter', 'open', '--json'], cwd=cwd)
        try:
            page = json.loads(cout)['data']['page']
        except (ValueError, KeyError, TypeError):
            continue
        if not ((page.get('pagination') or {}).get('next_cursor') or page.get('partial_results?')):
            open_cmd = {str((d.get('ticket') or {}).get('identifier')) for d in page.get('decisions', [])}
        break
    if open_cmd is None:
        log(f'{short}: open Commands unreadable or partial; rules 3 and 4 skipped on {repo} this run')

    prs = {}  # ticket -> list of PRs from branches aiur/<n> or aiur/<n>-<suffix>
    for p in gh_json(['pr', 'list', '-R', repo, '--state', 'all', '--limit', '500',
                      '--json', 'number,headRefName,isDraft,state,headRefOid,mergedAt'], []) or []:
        m = re.match(r'aiur/(\d+)(?:-|$)', p['headRefName'])
        if m:
            prs.setdefault(m.group(1), []).append(p)

    tickets = gh_json(['issue', 'list', '-R', repo, '--state', 'open', '--label', 'agent:queued', '--limit', '300',
                       '--json', 'number,title,labels,updatedAt'], None)
    if tickets is None:
        log(f'{short}: issue list unreadable; skipped')
        continue
    noop = {str(i['number']) for i in gh_json(['issue', 'list', '-R', repo, '--state', 'open', '--label', 'agent:queued',
                                                '--limit', '100', '--search', '"no-op turn limit" in:comments',
                                                '--json', 'number'], []) or []}

    for it in tickets:
        n, ns = it['number'], str(it['number'])
        labels = {l['name'] for l in it['labels']}
        if labels & {'agent:paused', 'agent:parked', 'epic'} or any(l.startswith('hold:') for l in labels):  # epics never dispatch
            skip_by.setdefault(short, set()).add(ns)
            continue
        tag = f'{short}#{n}'
        mine = prs.get(ns, [])
        open_pr = next((p for p in mine if p['state'] == 'OPEN'), None)
        merged = sorted((p for p in mine if p['state'] == 'MERGED'), key=lambda p: p.get('mergedAt') or '')

        # Rule 5: no-op loop -> fresh thread, once a day (live or not: a looping worker can look live).
        if ns in noop and due(f'r5:{tag}', 86400):
            cs = gh_json(['issue', 'view', ns, '-R', repo, '--json', 'comments'], {}) or {}
            hits = [c for c in cs.get('comments', []) if 'no-op turn limit' in c.get('body', '')
                    and NOW - ts(c.get('createdAt')) < 86400]
            if len(hits) >= 3:
                stale = sorted(labels & {'agent:error', 'agent:in-progress'})
                if stale:
                    relabel(repo, n, stale)
                    log(f'{tag} rule5 relabel {",".join(stale)} -> agent:rework')
                if DRY:
                    log(f'{tag} rule5 fresh-thread ({len(hits)} no-op comments in 24 h)')
                else:
                    rc, out, err = sh([f'{EXE}/fresh-thread.sh', short, ns], timeout=600)
                    log(f'{tag} rule5 fresh-thread rc={rc} ({len(hits)} no-op comments in 24 h): '
                        f'{(out.strip().splitlines() or [err.strip()[:160]])[-1]}')
                mark(f'r5:{tag}'); acted.add((short, n))
                continue

        if ns in live:
            continue

        # Rule 1: error / ci-red idle >= 20 min.
        red = sorted(labels & {'agent:error', 'agent:ci-red'})
        if red and due(f'r1:{tag}'):
            age = min(label_age_min(repo, n, l, it['updatedAt']) for l in red)
            if age >= 20:
                if open_pr:
                    cr = checks(repo, open_pr['headRefOid'])
                    failed = sorted({c['name'] for c in cr if c.get('conclusion') in BAD})
                    failed = [f for f in failed if f != 'required'] or failed or ['(no failed check)']
                    req = next((c for c in cr if c['name'] == 'required'), None)
                    updated = False
                    if short == 'core' and main_green_at and req and (
                            req.get('conclusion') == 'cancelled' or ts(req.get('started_at')) < main_green_at):
                        if DRY:
                            updated = True
                            log(f"{tag} rule1 update-branch PR #{open_pr['number']} at {open_pr['headRefOid'][:9]}")
                        else:
                            rc, out, err = sh(['gh', 'api', '-X', 'PUT', f"repos/{repo}/pulls/{open_pr['number']}/update-branch",
                                               '-f', f"expected_head_sha={open_pr['headRefOid']}"])
                            updated = rc == 0
                            log(f"{tag} rule1 update-branch PR #{open_pr['number']} rc={rc}"
                                + ('' if updated else f' {(err or out).strip()[:160]!r}'))
                    reason = (f"CI red on {', '.join(failed)}; main is green; branch updated from main: read the failing job and fix"
                              if updated else f"CI red on {', '.join(failed)}: read the failing job and fix")
                else:
                    reason = f"{red[0]} for {int(age)} min with no open PR: read the last error on the ticket and continue, or name your blocker in one line"
                relabel(repo, n, red)
                log(f'{tag} rule1 relabel {",".join(red)} -> agent:rework (idle {int(age)}m)')
                rework(repo, short, cwd, n, reason)
                mark(f'r1:{tag}'); acted.add((short, n))
                continue

        if 'agent:human-review' in labels:
            # Rule 2: draft PR with clean checks -> ready.
            if open_pr and open_pr['isDraft'] and due(f'r2:{tag}'):
                cr = checks(repo, open_pr['headRefOid'])
                if any(c['name'] == 'required' and c.get('conclusion') == 'success' for c in cr) and \
                        all(c.get('status') == 'completed' and c.get('conclusion') not in BAD for c in cr):
                    rc = 0 if DRY else sh(['gh', 'pr', 'ready', str(open_pr['number']), '-R', repo])[0]
                    log(f"{tag} rule2 gh pr ready #{open_pr['number']} rc={rc}")
                    mark(f'r2:{tag}'); acted.add((short, n))
                    continue
            if open_pr is None and open_cmd is not None and ns not in open_cmd:
                age = label_age_min(repo, n, 'agent:human-review', it['updatedAt'])
                # Rule 3: PR merged, no Command.
                if merged and age >= 45 and due(f'r3:{tag}') and relay_carded(repo, n, merged[-1].get('mergedAt')):
                    log(f"{tag} rule3 skip: the relay carded this round on Kevin's page after the PR merged")
                    mark(f'r3:{tag}'); acted.add((short, n))
                    continue
                if merged and age >= 45 and due(f'r3:{tag}'):
                    log(f"{tag} rule3 merged PR #{merged[-1]['number']}, no open Command, human-review {int(age)}m")
                    requeue_todo(repo, short, cwd, n, 'your PR merged; post your review round for Kevin as a non-blocking Command with media, or say what remains')
                    mark(f'r3:{tag}'); acted.add((short, n))
                    continue
                # Rule 4: no PR, no Command.
                if not merged and age >= 60 and due(f'r4:{tag}'):
                    log(f'{tag} rule4 no PR, no open Command, human-review {int(age)}m')
                    requeue_todo(repo, short, cwd, n, 'no PR and no question: finish and open a PR, or name your blocker in one line')
                    mark(f'r4:{tag}'); acted.add((short, n))
                    continue

        # Rule 6: orphaned claim probe on idle todo tickets.
        if 'agent:todo' in labels and 'agent:in-progress' not in labels and due(f'r6:{tag}'):
            age = label_age_min(repo, n, 'agent:todo', it['updatedAt'])
            if age >= 120 and not open_blockers(repo, n):
                rc, out, err = aiur(cwd, '--todo', ns)
                mark(f'r6:{tag}'); acted.add((short, n))
                if DRY:
                    log(f'{tag} rule6 --todo probe (todo {int(age)}m, no open blocker)')
                elif 'kept 1 in flight' in out + err:
                    first = state.get(f'orphan:{tag}', NOW)
                    state[f'orphan:{tag}'] = first
                    log(f'{tag} rule6 --todo kept 1 in flight: orphaned claim seen for {int((NOW - first) / 60)}m')
                    if NOW - first >= 1800 and due(f'r6log:{tag}', 86400):
                        replies(f'{tag} agent:todo {int(age)}m orphaned claim (--todo kept 1 in flight, no live agent, no in-progress label): Executor')
                        mark(f'r6log:{tag}')
                else:
                    state.pop(f'orphan:{tag}', None)
                    log(f'{tag} rule6 --todo rc={rc}: {(out or err).strip()[:160]!r}')

# Rule 7: whatever the ledger still calls STUCK and no rule handled.
rc, out, _ = sh(['python3', LEDGER], timeout=900)
for l in out.splitlines():
    m = re.match(r'STUCK (core|og)#(\d+) (\S+) (\d+)m idle( \[dispatch skips: [^\]]*\])?: (.*)$', l)
    if not m:
        if l.startswith('LEDGER-UNREADABLE'):
            log(l)
        continue
    short, n, st, idle, skip, title = m.groups()
    if (short, int(n)) in acted or n in live_by.get(short, ()) or n in skip_by.get(short, ()) or not due(f'r7:{short}#{n}'):
        continue
    replies(f"{short}#{n} {st} {idle}m {(skip.strip() + ' ') if skip else ''}no unstick rule matched: {title}")
    mark(f'r7:{short}#{n}')

if not DRY:
    tmp = DONE + '.tmp'
    with open(tmp, 'w') as f:
        f.writelines(f'{k} {v:.0f}\n' for k, v in state.items())
    os.replace(tmp, DONE)
print('exit=0 unstick')
