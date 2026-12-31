import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { differences, exceptionsIn, quotes, screenFailures, summary } from '../../../scripts/design/gate.mjs';
import { behind } from '../../../scripts/design/live.mjs';
import { allPages, designLines, lineOf, lineProblem } from '../../../scripts/design/pages.mjs';
import { greyBox, maybePackPicture, sha256 } from '../../../scripts/design/public-copy.mjs';
import { outdated, review } from '../../../scripts/design/ticket.mjs';

const NOW = 'aaaaaaaaaaaa';
const OLD = 'bbbbbbbbbbbb';
const sizes = ['390x844', '1440x900'];
const chat = { path: 'prototypes/ui/chat#open', id: 'chat', screenName: 'Task chat', name: '', designed: true };
const pages = [
  { ...chat, ticket: 12, sizes, version: NOW },
  {
    path: 'docs/design/x/Review.dc.html',
    id: 'Review',
    name: 'Review question',
    designed: true,
    sizes: ['390x844'],
    version: NOW,
  },
  { path: 'docs/design/x/Admin.dc.html', id: 'Admin', name: 'Admin', designed: true, sizes: ['390x844'], version: NOW },
];
const line = `Design: prototypes/ui/chat#open 390x844,1440x900 @${NOW}`;

test('a line passes only when it names the page, its sizes and the present version', () => {
  const problem = (text: string) => lineProblem(designLines(text)[0], pages);
  expect(problem(line)).toBe('');
  expect(problem(line.replace(NOW, OLD))).toContain(`now version ${NOW}`);
  expect(problem(line.replace('390x844', '391x844'))).toContain('no size 391x844');
  expect(problem('Design: prototypes/ui/gone#open 390x844')).toContain('does not exist');
  expect(problem('Design: prototypes/ui/chat 390x844')).toContain('name the states: open');
});

const ticket = (title: string, body = '', number = 0) => ({ number, title, body, labels: ['role:ui'] });

test('the line the check asks for passes for every page, however tall its sheet is', () => {
  const pages = allPages(fileURLToPath(new URL('../../..', import.meta.url))).filter((page) => page.sizes.length);
  const wrong = pages.filter((page) => lineProblem(designLines(lineOf(page))[0], pages));
  expect(wrong.map(lineOf)).toEqual([]);
});

test('a screen ticket is filled in when its page is certain and refused when it is not', () => {
  expect(review(ticket('Port it', 'Text.', 12), pages).body).toBe(`Text.\n\n${line}\n`);
  expect(review(ticket('Task chat: port the design'), pages).body).toContain(line);
  expect(review(ticket('Admin shows a wrong sum'), pages).refuse).toContain('Is it one of these?');
  expect(review(ticket('Fix it', 'Send it to Review first.'), pages).body).toBeUndefined();
  expect(review(ticket('Fix it', 'Design: prototypes/ui/gone#x 390x844'), pages).refuse).toContain('does not exist');
  expect(review(ticket('Task chat: port', 'Design: none, no design'), pages).refuse).toContain('has a design');
  expect(review(ticket('New thing', 'Design: none, nobody drew it yet'), pages)).toEqual({});
  expect(review({ ...ticket('Faster server'), labels: ['bug'] }, pages)).toEqual({});
});

test('an open ticket follows a newer version of its page', () => {
  const [change] = outdated(line.replace(NOW, OLD), pages);
  expect(change.next).toBe(line);
  expect(outdated(line, pages)).toEqual([]);
});

const entry = { source: 'docs/design/x/Review.dc.html', own: ['apps/web/src/review/'] };
const frame = (parts: Record<string, boolean>, image = true) => {
  const named = Object.entries(parts).map(([name, pass]) => [name, { pass }]);
  return { width: 390, height: 844, image: { pass: image }, parts: Object.fromEntries(named) };
};
const report = (parts: Record<string, boolean>, errors: string[] = []) => ({
  errors,
  notDesigned: [],
  frames: errors.length ? [] : [frame(parts)],
});
const judge = (more: object) =>
  screenFailures({
    screen: 'review',
    entry,
    changed: ['apps/web/src/review/Card.tsx'],
    lines: designLines(body),
    pages,
    exceptions: [],
    ...more,
  });
const body = `Design: docs/design/x/Review.dc.html 390x844 @${NOW}`;

test('a change to a screen passes only when it names its design and matches it', () => {
  expect(judge({ report: report({ header: true }) })).toEqual([]);
  expect(judge({ report: report({ header: true }), lines: [] })[0]).toContain("doesn't name the design");
  expect(judge({ report: report({ header: false }) })[0]).toContain('differs from its design: 390x844 header');
});

test('a screen that could not be compared never passes, whatever was allowed', () => {
  const exceptions = [{ screen: 'review', valid: true }];
  expect(judge({ report: null })[0]).toBe('no comparison was made');
  expect(judge({ report: report({}, ['capture error: gone']), exceptions })[0]).toContain('capture error: gone');
});

test("a difference is allowed only with Kevin's checked words", () => {
  const url = 'https://github.com/o/r/issues/1#issuecomment-2';
  expect(exceptionsIn(`Design exception: review "keep it wide" ${url}`)).toEqual([
    { screen: 'review', words: 'keep it wide', url },
  ]);
  const differs = report({ header: false });
  expect(judge({ report: differs, exceptions: [{ screen: 'review', valid: false }] })).toHaveLength(1);
  expect(judge({ report: differs, exceptions: [{ screen: 'review', valid: true }] })).toEqual([]);
});

test('a difference main already has may stay, a new one may not', () => {
  const known = { ...entry, known: ['390x844 header'] };
  const shared = { changed: ['apps/web/src/components/glass/orb.css'], lines: [] };
  expect(judge({ ...shared, entry: known, report: report({ header: false }) })).toEqual([]);
  expect(judge({ entry: known, report: report({ header: false }) })).toEqual([]);
  expect(judge({ entry: known, report: report({ header: false, footer: false }) })[0]).toMatch(/: 390x844 footer$/);
  expect(judge({ ...shared, report: report({ header: false }) })).toHaveLength(1);
  expect(summary([{ screen: 'review', entry: known, failures: [] }], []).text).toContain('known: 390x844 header');
  expect(differences({ frames: [frame({ header: true }, false)] })).toEqual(['390x844 frame']);
});

test("the words count when a member of the organisation wrote them, and not from a stranger's comment", () => {
  const comment = { author_association: 'MEMBER', body: '> Please **keep it wide** here' };
  expect(quotes(comment, 'keep it wide')).toBe(true);
  expect(quotes({ ...comment, author_association: 'OWNER' }, 'keep it wide')).toBe(true);
  expect(quotes(comment, 'make it narrow')).toBe(false);
  expect(quotes(comment, '**')).toBe(false);
  expect(quotes({ ...comment, author_association: 'CONTRIBUTOR' }, 'keep it wide')).toBe(false);
});

test('a design that is newer live than in the repository fails', () => {
  const sources = { a: { title: 'Canvas', version: '100-aa' }, b: { title: 'Page', design: false, version: '1-a' } };
  expect(behind(sources, { a: '100-aa', b: '9-z' })).toEqual([]);
  const late = behind(sources, { a: '200-bb' });
  expect(late).toHaveLength(1);
  expect(summary([], late).failed).toBe(true);
});

test('a small picture nobody listed is taken for a pack picture; a screenshot, a grey box or a listed one is not', () => {
  const picture = (size: [number, number]) =>
    Buffer.from(greyBox(size).toString('latin1').replace('grey box', 'pack art'), 'latin1');
  expect(maybePackPicture(picture([256, 256]), new Set())).toBe(true);
  expect(maybePackPicture(picture([256, 256]), new Set([sha256(picture([256, 256]))]))).toBe(false);
  expect(maybePackPicture(greyBox([256, 256]), new Set())).toBe(false);
  expect(maybePackPicture(picture([390, 844]), new Set())).toBe(false);
  const text = summary([], [], ['docs/design/x/orc.png']);
  expect(text.failed).toBe(true);
});

/** Run the check as CI does, in a repository where one commit changes `changed`. */
function runGate(changed: string, screens: string[], parts?: Record<string, boolean>) {
  const root = mkdtempSync(join(tmpdir(), 'design-check-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = () => {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    const tied = { source: 'docs/design/x/Chat.dc.html', own: ['apps/web/src/chat/'] };
    put('apps/web/design-parity/screens.json', JSON.stringify({ screens: { chat: tied } }));
    put('prototypes/ui/sources.json', '{}');
    const base = commit();
    put(changed, 'changed');
    commit();
    put('pr.json', JSON.stringify({ body: 'No design named.', head: { ref: 'x' } }));
    if (parts) put('reports/chat/parity.json', JSON.stringify(report(parts)));
    const gate = fileURLToPath(new URL('../../../scripts/design/gate.mjs', import.meta.url));
    const touched = JSON.stringify(screens.map((screen) => ({ screen })));
    const args = ['--pr', 'pr.json', '--base', base, '--reports', 'reports', '--screens', touched, '--out', 'out.md'];
    const { status, stdout } = spawnSync('node', [gate, ...args], { cwd: root, encoding: 'utf8' });
    return { status, stdout };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the check is red for a screen that left its design, and for one that was not compared', () => {
  const shared = 'apps/web/src/components/glass/orb.css';
  const red = runGate(shared, ['chat'], { header: false });
  expect(red.stdout).toContain('differs from its design: 390x844 header');
  expect(red.status).toBe(1);
  expect(runGate(shared, ['chat']).status).toBe(1);
  expect(runGate(shared, ['chat'], { header: true }).status).toBe(0);
});

test('a screen without a design passes untouched', () => {
  expect(runGate('apps/web/src/credits/Credits.tsx', [])).toMatchObject({ status: 0 });
});

test('every design the check compares is a page that a `Design:` line can name', () => {
  const registry = fileURLToPath(new URL('../../../apps/web/design-parity/screens.json', import.meta.url));
  const { screens } = JSON.parse(readFileSync(registry, 'utf8')) as { screens: Record<string, { source: string }> };
  const pages = new Set(allPages().map(({ path }) => path.split('#')[0]));
  const sources = Object.values(screens).map(({ source }) => source.replace(/\/design\.json$/, ''));
  expect(sources.filter((source) => !pages.has(source))).toEqual([]);
});
