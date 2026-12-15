#!/usr/bin/env python3
"""Flag open tickets and PRs that build outdated or duplicate work (stale-work audit 2026-12-15).

Kevin 12-15, on a card that showed the old "2000" title banner: "this is extremely old and duplicate, which makes me
worried we're doing duplicate outdated work". Audit and causes: docs/research/2026-12-15-stale-work-audit.md.

Prints one `STALE-WORK <kind> <repo>#<n> <detail>` line per finding (nothing when clean), for host-pipeline-health.sh:
  ARCHIVED-DESIGN  an open ticket names a canvas board that is on the Archive page (prototype-map.md "## Archive")
  ORPHAN-PR        an open PR whose every Closes/Refs ticket is closed (close it, or reopen the ticket with a reason)
  DEAD-BLOCKER     an open ticket whose body says "Blocked by #n" and every such #n is closed (drop the line or close)
  DUP-TITLE        two open tickets in one repo with near-identical titles (keep the one with more progress)
Read-only: it never closes, labels or queues anything.
"""
import difflib, json, os, re, subprocess, sys

REPOS = ['its-everdred/open-game-maker', 'its-everdred/open-games']
CORE = os.path.expanduser('~/games/open-game-maker-2000')
MAP = 'docs/design/ux-canvas/prototype-map.md'
MAP_REFS = ['origin/main', 'origin/exec/canvas-click-prototype']
SCRATCH_ARCHIVE = os.path.expanduser('~/.local/state/ogm/scratch/proto/map-archive.md')


def gh(*a):
    p = subprocess.run(['gh', *a], capture_output=True, text=True, timeout=120)
    return json.loads(p.stdout or '[]') if p.returncode == 0 else []


def archived_boards():
    text = ''
    for ref in MAP_REFS:
        p = subprocess.run(['git', '-C', CORE, 'show', f'{ref}:{MAP}'], capture_output=True, text=True)
        if p.returncode == 0 and '## Archive' in p.stdout:
            text = p.stdout.split('## Archive', 1)[1]
            break
    if not text and os.path.exists(SCRATCH_ARCHIVE):
        text = open(SCRATCH_ARCHIVE).read()
    return set(re.findall(r'^\| `([A-Za-z0-9]+)`', text, re.M))


def design_boards(body):
    """Board names a ticket's Design lines point at: #play-<Board> anchors, `Board` code spans, 'artboards A, B'."""
    out = set(re.findall(r'#play-([A-Za-z0-9]+)', body))
    for line in body.splitlines():
        if not re.match(r'\s*(\*\*)?Design', line):
            continue
        out |= set(re.findall(r'`([A-Z][A-Za-z0-9]+)`', line))
        m = re.search(r'artboards? ([^)\n.;]+)', line)
        if m:
            out |= {w for w in re.findall(r'\b([A-Z][a-z]+[A-Z][A-Za-z0-9]*|[A-Z][a-z]+)\b', m.group(1))}
    return out


def main():
    arch = archived_boards()
    for repo in REPOS:
        short = repo.split('/')[1]
        issues = gh('issue', 'list', '-R', repo, '--state', 'open', '--limit', '1000', '--json', 'number,title,body')
        closed = {i['number'] for i in gh('issue', 'list', '-R', repo, '--state', 'closed', '--limit', '4000', '--json', 'number')}
        prs = gh('pr', 'list', '-R', repo, '--state', 'open', '--limit', '300', '--json', 'number,title,body')
        for i in issues:
            body = i.get('body') or ''
            hit = sorted(design_boards(body) & arch)
            if hit and 'Scope update' not in body[:400]:
                print(f"STALE-WORK ARCHIVED-DESIGN {short}#{i['number']} names archived board(s) {', '.join(hit)}: {i['title'][:70]}")
            bl = {int(n) for pre, n in re.findall(r'[Bb]locked by ((?:open-games |open-game-maker |its-everdred/[a-z-]+)?)#(\d+)', body)
                  if not pre.strip() or pre.strip().endswith(short)}  # same-repo blockers only
            if bl and bl <= closed:
                print(f"STALE-WORK DEAD-BLOCKER {short}#{i['number']} every 'Blocked by' ticket is closed ({', '.join('#%d' % n for n in sorted(bl))}): {i['title'][:70]}")
        for p in prs:
            refs = {int(n) for n in re.findall(r'(?:Closes|Fixes|Resolves|Refs) #(\d+)', p.get('body') or '', re.I)}
            if refs and refs <= closed:
                print(f"STALE-WORK ORPHAN-PR {short}#{p['number']} its ticket(s) {', '.join('#%d' % n for n in sorted(refs))} are closed: {p['title'][:70]}")
        norm = [(i['number'], re.sub(r'[^a-z0-9 ]', '', i['title'].lower())) for i in issues]
        for x in range(len(norm)):
            for y in range(x + 1, len(norm)):
                a, b = norm[x][1], norm[y][1]
                wa, wb = ({w.rstrip('s') for w in t.split() if not re.search(r'\d', w)} for t in (a, b))
                if wa == wb:  # a numbered series (pack watch dates, bake-off arms 1a/1b), not a duplicate
                    continue
                if a and b and difflib.SequenceMatcher(None, a, b).ratio() >= 0.9:
                    print(f"STALE-WORK DUP-TITLE {short}#{norm[x][0]} and #{norm[y][0]} have near-identical titles")


if __name__ == '__main__':
    sys.exit(main())
