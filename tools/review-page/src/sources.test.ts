import { isReviewable } from './build.ts';
import { expect, it } from 'vitest';
import { feedCards } from './feeds.ts';
import { collectCommands, collectReviewTickets, type Run, type Source } from './sources.js';
import { commandMedia, InvalidAudioError, MediaStager } from './media.js';

const source: Source = { key: 'core', checkout: '.', repository: 'example/repo', aiur: 'aiur', decideRepo: 'core' };

it('reads open Commands and rejects an unavailable listing', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_ab Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_ab',
              question: 'Review?',
              created_at: '',
              ticket: { identifier: '2' },
              options: [{ id: 'yes', label: 'Yes' }],
            },
          },
        });
  expect(collectCommands(source, run, () => [])[0]?.ticket).toBe(2);
  expect(() =>
    collectCommands(
      source,
      () => 'offline',
      () => [],
    ),
  ).toThrow('Cannot read Commands');
});

it('checks creator-marked Commands while keeping Executor routes out of the review page', () => {
  const run =
    (route?: string): Run =>
    (_program, args) =>
      args.includes('--filter')
        ? 'Commands captured\ndec_aa Needs you'
        : JSON.stringify({
            data: {
              selected: {
                decision_id: 'dec_aa',
                question: 'Which look?',
                created_at: '2026-12-01T03:01:06Z',
                ticket: { identifier: 2 },
                authority: 'supervisor_allowed',
                route,
                context: { long_context_markdown: '<!-- gm-audience:creator -->' },
                options: ['a', 'b', 'c'].map((id) => ({ id, label: id, media: [id] })),
              },
            },
          });
  const media = (items: unknown[]) => items.map((item) => ({ kind: 'img' as const, src: String(item) }));
  expect(() => collectCommands(source, run(), media)).toThrow('fewer than eight media options');
  expect(collectCommands(source, run('tracker_retry'), media)).toEqual([]);
  expect(collectCommands(source, run('executor'), media)).toEqual([]);
});

it('fails the build with the Command id for an incomplete audio choice', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Music?',
              created_at: '',
              ticket: { identifier: 2 },
              options: [
                { id: 'a', label: 'A', media: ['a.mp3'] },
                { id: 'b', label: 'B', media: [] },
              ],
            },
          },
        });
  expect(() =>
    collectCommands(source, run, (items) => items.map((item) => ({ kind: 'audio', src: String(item) }))),
  ).toThrow('Command dec_aa: Command dec_aa has no playable audio for: b');
});

it('quarantines a broken historical audio Command with a repair reason', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Music?',
              created_at: '2026-11-30T00:00:00Z',
              ticket: { identifier: 2 },
              options: [
                { id: 'a', label: 'A', media: [{ kind: 'audio' }] },
                { id: 'b', label: 'B', media: [] },
              ],
            },
          },
        });
  const quarantined: { repo: string; ticket: number; decision: string; reason: string }[] = [];
  expect(
    collectCommands(
      source,
      run,
      (items) => items.map(() => ({ kind: 'audio', src: 'a.mp3' })),
      (entry) => quarantined.push(entry),
    ),
  ).toEqual([]);
  expect(quarantined).toMatchObject([
    { repo: 'core', ticket: 2, decision: 'dec_aa', reason: expect.stringContaining('no playable audio') },
  ]);
});

it('quarantines a missing shared audio file on a historical Command', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Music?',
              created_at: '2026-11-30T00:00:00Z',
              ticket: { identifier: 2 },
              media: [{ kind: 'audio', attachment_id: 'missing' }],
              options: [
                { id: 'a', label: 'A' },
                { id: 'b', label: 'B' },
              ],
            },
          },
        });
  const quarantined: { repo: string; ticket: number; decision: string; reason: string }[] = [];
  expect(
    collectCommands(
      source,
      run,
      () => {
        throw new Error('Command media is missing, unsupported, or outside the allowed roots');
      },
      (entry) => quarantined.push(entry),
    ),
  ).toEqual([]);
  expect(quarantined).toMatchObject([
    { decision: 'dec_aa', reason: 'Command media is missing, unsupported, or outside the allowed roots' },
  ]);
});

it('recognizes a legacy shared audio path without a media kind', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Music?',
              created_at: '2026-11-30T00:00:00Z',
              ticket: { identifier: 2 },
              media: [{ locator: { kind: 'path', value: '/missing.mp3' } }],
              options: [
                { id: 'a', label: 'A' },
                { id: 'b', label: 'B' },
              ],
            },
          },
        });
  const quarantined: { repo: string; ticket: number; decision: string; reason: string }[] = [];
  expect(
    collectCommands(
      source,
      run,
      () => {
        throw new Error('Command media is missing, unsupported, or outside the allowed roots');
      },
      (entry) => quarantined.push(entry),
    ),
  ).toEqual([]);
  expect(quarantined).toMatchObject([
    { decision: 'dec_aa', reason: 'Command media is missing, unsupported, or outside the allowed roots' },
  ]);
});

it('quarantines a MIME-only historical audio attachment but propagates infrastructure errors', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Music?',
              created_at: '2026-11-30T00:00:00Z',
              ticket: { identifier: 2 },
              media: [{ mime_type: 'audio/mpeg', locator: { kind: 'attachment', attachment_id: 'med_aa' } }],
              options: [
                { id: 'a', label: 'A' },
                { id: 'b', label: 'B' },
              ],
            },
          },
        });
  const quarantined: { repo: string; ticket: number; decision: string; reason: string }[] = [];
  expect(
    collectCommands(
      source,
      run,
      () => {
        throw new InvalidAudioError('audio could not be decoded');
      },
      (entry) => quarantined.push(entry),
    ),
  ).toEqual([]);
  expect(quarantined).toMatchObject([{ decision: 'dec_aa', reason: 'audio could not be decoded' }]);
  expect(() =>
    collectCommands(
      source,
      run,
      () => {
        throw new Error('spawn ffmpeg ENOENT');
      },
      (entry) => quarantined.push(entry),
    ),
  ).toThrow('spawn ffmpeg ENOENT');
  expect(quarantined).toHaveLength(1);
});

it('fails the build with the Command id for unavailable media', () => {
  const run: Run = (_program, args) =>
    args.includes('--filter')
      ? 'Commands captured\ndec_aa Needs you'
      : JSON.stringify({
          data: {
            selected: {
              decision_id: 'dec_aa',
              question: 'Review?',
              created_at: '',
              ticket: { identifier: 2 },
              options: [{ id: 'a', label: 'A', media: [{ attachment_id: 'missing' }] }],
            },
          },
        });
  const stager = new MediaStager('.', []);
  expect(() => collectCommands(source, run, (items) => commandMedia(items, new Map(), stager))).toThrow(
    'Command dec_aa: Command media is missing',
  );
  expect(() =>
    collectCommands(source, run, (items) => {
      if (items.length) throw new Error('audio decode failed');
      return [];
    }),
  ).toThrow('Command dec_aa: audio decode failed');
});

it('requires engine media for pack feeds and keeps round options', () => {
  const line = JSON.stringify({ key: 'demo', engine_image: '/render.png', options: ['A', 'B'], ticket: 12 });
  expect(feedCards('pixel-preview', line, () => undefined)).toEqual([]);
  const cards = feedCards('pixel-preview', line, (path) => ({ kind: 'img', src: path }));
  expect(cards[0]?.shared[0]?.src).toBe('/render.png');
  expect(cards[0]?.options.map((option) => option.id)).toEqual(['a', 'b']);
});

it('uses the live preview URL for a round, including its scenario', () => {
  const line = JSON.stringify({
    key: 'round',
    image: '/render.png',
    play: 'https://example.test/old',
    preview_url: 'https://example.test/live/demo/12/?scenario=yard',
  });
  const cards = feedCards('rounds', line, (path) => ({ kind: 'img', src: path }));
  expect(cards[0]?.play).toBe('https://example.test/live/demo/12/?scenario=yard');
  const playableOnly = feedCards(
    'rounds',
    JSON.stringify({ key: 'live', preview_url: 'https://example.test/live/demo/12' }),
    () => undefined,
  );
  expect(playableOnly[0]?.play).toBe('https://example.test/live/demo/12');
});

it('uses workpad and relevant PR media for human-review tickets', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify([{ number: 12, title: 'Review', body: '' }]);
    if (args[0] === 'issue')
      return JSON.stringify({
        comments: [
          { body: '## Agent Workpad\nworkpad.png', author: { login: 'worker' } },
          { body: '## Agent Workpad\nspoof.png', author: { login: 'stranger' } },
        ],
      });
    return JSON.stringify([
      { body: 'Closes #12\npr.png', author: { login: 'worker' } },
      { body: 'Closes #123\nother.png', author: { login: 'worker' } },
    ]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
    [...text.matchAll(/\w+\.png/g)].map((m) => ({ kind: 'img', src: m[0] })),
  );
  expect(cards[0]?.shared.map((media) => media.src)).toEqual(['workpad.png', 'pr.png']);
  const other = collectReviewTickets({ ...source, id: 'second', trustedAuthors: ['worker'] }, run, (text) =>
    [...text.matchAll(/\w+\.png/g)].map((m) => ({ kind: 'img', src: m[0] })),
  );
  expect(other[0]?.key).not.toBe(cards[0]?.key);
});

it('requires published play links on gameplay review tickets', () => {
  const makeRun =
    (play: string): Run =>
    (_program, args) => {
      if (args[0] === 'issue' && args[1] === 'list')
        return JSON.stringify([
          { number: 12, title: 'Rules', body: '', labels: [{ name: 'role:gameplay' }], updatedAt: '2026-12-02' },
        ]);
      if (args[0] === 'issue') return JSON.stringify({ comments: [] });
      return JSON.stringify([{ body: `Closes #12\nPlay: ${play}\nstill.png`, author: { login: 'worker' } }]);
    };
  const cards = (play: string) =>
    collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, makeRun(play), () => [
      { kind: 'img', src: 'still.png' },
    ]);
  expect(isReviewable(cards('https://example.test/not-a-build')[0]!)).toBe(false);
  expect(cards('https://example.test/play/demo')[0]).toMatchObject({
    requiresPlay: true,
    play: 'https://example.test/play/demo',
  });
  expect(isReviewable(cards('https://example.test/play/demo')[0]!)).toBe(true);
  const playOnly = collectReviewTickets(
    { ...source, trustedAuthors: ['worker'] },
    makeRun('https://example.test/play/demo'),
    () => [],
  );
  expect(playOnly[0]?.play).toBe('https://example.test/play/demo');
  const blocked = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, makeRun(''), () => []);
  expect(blocked[0]).toMatchObject({ requiresPlay: true });
  expect(isReviewable(blocked[0]!)).toBe(false);
});

// A worker that re-runs gm design parity posts the new report later; the gate must read that one, not the stale one.
it('takes the newest Parity line from a review ticket', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Board', body: '', labels: [], updatedAt: '2026-12-02' }]);
    if (args[0] === 'issue')
      return JSON.stringify({
        comments: [
          {
            body: '## Agent Workpad\nParity: /r/old/parity.json\nParity: /r/new/parity.json',
            author: { login: 'worker' },
          },
        ],
      });
    return JSON.stringify([]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, () => [
    { kind: 'img', src: 'still.png' },
  ]);
  expect(cards[0]?.parity).toBe('/r/new/parity.json');
});
