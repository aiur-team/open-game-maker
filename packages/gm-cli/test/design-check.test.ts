import { expect, test } from 'vitest';
import { differences, exceptionsIn, screenFailures, summary } from '../../../scripts/design/gate.mjs';
import { behind } from '../../../scripts/design/live.mjs';
import { designLines, lineProblem } from '../../../scripts/design/pages.mjs';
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

const entry = { source: 'docs/design/x/Review.dc.html', own: ['apps/web/src/review/'], known: ['390x844 header'] };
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

test('a change to a shared part may keep a known difference but not add one', () => {
  const shared = { changed: ['apps/web/src/components/glass/orb.css'], lines: [] };
  expect(judge({ ...shared, report: report({ header: false }) })).toEqual([]);
  expect(judge({ ...shared, report: report({ header: false, footer: false }) })[0]).toMatch(/: 390x844 footer$/);
  expect(differences({ frames: [frame({ header: true }, false)] })).toEqual(['390x844 frame']);
});

test('a design that is newer live than in the repository fails, and an old pull request is told but not blocked', () => {
  const sources = { a: { title: 'Canvas', version: '100-aa' }, b: { title: 'Page', design: false, version: '1-a' } };
  expect(behind(sources, { a: '100-aa', b: '9-z' })).toEqual([]);
  const late = behind(sources, { a: '200-bb' });
  expect(late).toHaveLength(1);
  expect(summary([], late, { mode: 'block', old: false }).text).toContain('This blocks the merge');
  expect(summary([], late, { mode: 'block', old: true }).text).toContain('not blocked');
});

test('a small picture nobody listed is taken for a pack picture; a screenshot, a grey box or a listed one is not', () => {
  const picture = (size: [number, number]) =>
    Buffer.from(greyBox(size).toString('latin1').replace('grey box', 'pack art'), 'latin1');
  expect(maybePackPicture(picture([256, 256]), new Set())).toBe(true);
  expect(maybePackPicture(picture([256, 256]), new Set([sha256(picture([256, 256]))]))).toBe(false);
  expect(maybePackPicture(greyBox([256, 256]), new Set())).toBe(false);
  expect(maybePackPicture(picture([390, 844]), new Set())).toBe(false);
  const text = summary([], [], { mode: 'block', old: false, pictures: ['docs/design/x/orc.png'] });
  expect(text.failed).toBe(true);
});
