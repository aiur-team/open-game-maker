"""Fills the placeholders of the pull request's text from the logs of the last run. Stops when a result is missing."""
import re
import subprocess
from pathlib import Path

L = Path('/home/user/wt/out/3791b')
W = '/home/user/wt/3791b'


def git(*args):
    return subprocess.run(['git', '-C', W, *args], capture_output=True, text=True, check=True).stdout.strip()


def find(name, pattern):
    text = (L / name).read_text()
    found = re.search(pattern, text, re.M)
    if not found:
        raise SystemExit(f'{name}: nothing matches {pattern}')
    return found


head, base = git('rev-parse', 'HEAD'), git('merge-base', 'HEAD', 'origin/main')
short = head[:9]
for name in ('checks-api.log', 'checks-web.log', 'checks-prefs.log'):
    find(name, rf'^== checks \w+, \S+ at {short} on {base[:9]}, 0 changed files$')
find('first.log', rf'^== first \S+, branch {short}, main {base[:9]}, 0 changed files$')
for what in ('the server and its packages', 'types', 'tests', 'eslint'):
    find('checks-api.log', rf'^{what}, exit 0$')
for what in ('types', 'eslint', 'unit tests'):
    find('checks-web.log', rf'^{what}, exit 0$')
for what in ('gm-cli', 'game-repo-template', 'skills/gm-core'):
    find('checks-prefs.log', rf'^{what}, exit 0$')
find('checks-prefs.log', r'^preferences ok')
api = find('checks-api.log', r'Tests  (\d+) passed \(\1\)')[1], find('checks-api.log', r'Test Files  (\d+) passed \(\1\)')[1]
web = find('checks-web.log', r'Tests  (\d+) passed \(\1\)')[1], find('checks-web.log', r'Test Files  (\d+) passed \(\1\)')[1]
cli = find('checks-prefs.log', r'cli: +Tests  (\d+) passed \(\1\)')[1]
template = find('checks-prefs.log', r'template: +Tests  (\d+) passed \(\1\)')[1]
config = find('checks-prefs.log', r'config: +Tests  1 failed \| (\d+) passed')[1]
find('checks-prefs.log', r'preserves an existing file when an atomic force-write cannot start')
find('first.log', r'^new spec, before: +7 failed 7 skipped')
for kind in ('after', 'ci'):
    find('first.log', rf'^new spec, {kind}: +7 skipped 7 passed')
for kind in ('before', 'after'):
    find('first.log', rf'^walk {kind}: +59 passed')
find('copy.log', r'^\s+1 passed')
states = {'idle': 'empty', 'text': 'typed', 'chips': 'with files', 'dictate': 'dictating', 'muted': 'muted', 'live': 'live call'}


def tiles(kind, state):
    return find('board.log', rf'^-- {kind} {re.escape(state)}\ndesign compare: \w+ \S+, (\d+)/\d+ tiles')[1]


boxes = ', '.join(f"{name} {tiles('before', state)} → {tiles('after', state)}" for state, name in states.items())
bar = [(tiles('before', f'editor-{size}'), tiles('after', f'editor-{size}')) for size in ('390x844', '844x390', '1440x900')]
task = tiles('before', 'foot-TicketChat'), tiles('after', 'foot-TicketChat')
if any(now != '0' for _before, now in bar):
    raise SystemExit(f"the editor's bar differs from its board: {bar}")
tests = f'''- `pnpm --filter @ogm/api exec vitest run test/game-conversation test/executor-thread test/build-chat test/voice test/rate-limit test/gameplay`: {api[0]} passed in {api[1]} files. On main's server code 11 of the new and changed tests fail.
- `pnpm --filter @ogm/web exec playwright test e2e/composer-several-lines.spec.ts`: 7 passed, on the build that CI makes and on one with the private chat switched on, as on the live site. On main's build all 7 fail.
- `pnpm --filter @ogm/web exec playwright test e2e/build-chat.spec.ts -g "dictation and live voice"`: 1 passed, in a copy that takes both words. This machine's browser says `flow-start` where CI's says `flex-start`, so the original stops halfway here, on main too.
- The other browser tests that open a message box, a chat or the Executor's bar, on 2205c343d (before the last changes to the server and to one chip in the UI list): 298 passed, 1 failed. The failing one is the original of the test above.
- `pnpm --filter @ogm/web exec vitest run src/features/build-chat src/features/chat-bar src/components/glass src/app/tokens.test.ts src/routes/admin/ui src/routes/new`: {web[0]} passed in {web[1]} files.
- `tsc --noEmit` for the app and the server, `eslint` on the changed files, `ui-lint`, `source-size`, the check of the generated tokens, `gm prefs check`: passed.
- The tests that read the preference lists: {cli} passed in `gm-cli`, {template} in `game-repo-template`, and those of `skills/gm-core`.
- `pnpm --filter @ogm/config test`: {config} passed, 1 failed. "preserves an existing file when an atomic force-write cannot start" fails on this machine because it runs as root, on main too.
- `gm design compare`, tiles that differ from the board, before → now, of 375 each: {boxes}, a task's chat {task[0]} → {task[1]}. In the editor's bar {bar[0][0]}, {bar[1][0]} and {bar[2][0]} → none at any size.
- A walk through every chat with the box, not committed: 59 steps on main and here, 162 pictures each, looked at by eye.'''
text = (L / 'pr-box.md').read_text()
for name, value in {
    'RAW': 'https://raw.githubusercontent.com/its-everdred/open-game-maker/cloud/stills-3791b',
    'HEAD': head,
    'BASE': base,
    'TESTS': tests,
}.items():
    if f'@@{name}@@' not in text:
        raise SystemExit(f'no place for {name}')
    text = text.replace(f'@@{name}@@', value)
if '@@' in text:
    raise SystemExit('a placeholder is left')
(L / 'pr-body.md').write_text(text)
print(tests)
