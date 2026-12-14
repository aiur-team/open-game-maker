import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Card, Media } from './cards.js';
import { commandCard } from './cards.js';
import { gateParityRounds } from './parity-round.js';
import type { Source } from './sources.js';

let root: string, checkout: string, state: string, attention: string, calls: string[][];
const source = (): Source => ({ key: 'og', checkout, repository: 'example/games', aiur: 'aiur', decideRepo: 'og' });

function card(extra: Partial<Card> = {}): Card {
  return {
    key: 'dec_1',
    repo: 'og',
    ticket: 1410,
    decision: 'dec_1',
    title: 'Versus board',
    at: '2026-12-05T00:00:00Z',
    mode: 'review',
    shared: [{ kind: 'img', src: 'm/worker.jpg' }],
    options: [],
    play: 'https://app.example/play/blobs?build=b7',
    ...extra,
  };
}

function decisions(screen: Record<string, string>) {
  mkdirSync(join(checkout, 'games', 'blobs', 'review'), { recursive: true });
  writeFileSync(
    join(checkout, 'games', 'blobs', 'review', 'decisions.json'),
    JSON.stringify({ screens: { 'versus-play': screen, title: { target: null } } }),
  );
}

function report(pass: boolean, build = 'b7'): string {
  const dir = join(root, 'parity', 'versus-play');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'parity-versus-play-390x844.png'), 'png');
  const part = pass
    ? { pass: true, delta: { x: 0, y: 1, w: 0, h: 0 } }
    : { pass: false, delta: { x: 14, y: -6, w: 0, h: 22 }, image: { ssim: 0.71, meanColour: 18.2, pass: false } };
  writeFileSync(
    join(dir, 'parity.json'),
    JSON.stringify({
      version: 1,
      game: 'blobs',
      screen: 'versus-play',
      build,
      buildVerified: true,
      errors: [],
      frames: [
        {
          width: 390,
          height: 844,
          image: { ssim: pass ? 0.995 : 0.82, meanColour: 2, pass },
          parts: { scoreboard: part },
          pass,
          sheet: 'parity-versus-play-390x844.png',
        },
      ],
      pass,
    }),
  );
  return join(dir, 'parity.json');
}

function gate(
  open: Card[],
  labels: string[],
  stage = (path: string): Media | undefined => ({ kind: 'img', src: `m/${path.split('/').pop()}` }),
) {
  return gateParityRounds(open, {
    source,
    labels: () => labels,
    stage,
    permitted: (path) => path.startsWith(root),
    run: (program, args) => {
      calls.push([program, ...args]);
      return JSON.stringify({ labels: labels.map((name) => ({ name })) });
    },
    decide: 'decide.sh',
    state,
    attention,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parity-round-'));
  checkout = join(root, 'og');
  state = join(root, 'state');
  attention = join(root, 'attention.md');
  mkdirSync(state);
  calls = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it('leaves a UI round with no mock or design source untouched (Kevin 2026-12-05: gate only screens with mocks)', () => {
  decisions({ target: 'review/999/idle.png' });
  const open = [card()];
  const before = structuredClone(open);
  expect(gate(open, ['role:ui']).size).toBe(0);
  expect(open).toEqual(before);
  expect(calls).toEqual([]);
});

/* Kevin 2026-12-08, "Advise only" (#2154): the differences show on the card and nothing is held back or reworked. */
it('cards a failing round with its sheets captioned by the measured deltas', () => {
  decisions({ target: 'review/1410/01-idle.png', source: 'design/versus.html' });
  const open = [card({ parity: report(false) })];
  expect(gate(open, ['role:ui']).size).toBe(0);
  expect(open[0]!.shared.map((item) => item.src)).toEqual(['m/parity-versus-play-390x844.png', 'm/worker.jpg']);
  expect(open[0]!.shared[0]!.meta?.kind).toContain('390x844 scoreboard: off x14 y-6 w0 h22 px, ssim 0.710');
  expect(open[0]!.shared[0]!.meta?.kind).toContain('390x844 frame: ssim 0.820');
  expect(calls).toEqual([]);
});

it.each([
  ['no report', () => undefined],
  ['another build', () => report(true, 'b6')],
  ['outside the media roots', () => '/etc/hostname'],
])('cards a mocked screen with %s, showing no sheet it cannot vouch for', (_, make) => {
  decisions({ target: 'review/1410/01-idle.png', source: 'design/versus.html' });
  const parity = make();
  const open = [card(parity ? { parity } : {})];
  expect(gate(open, ['role:ui']).size).toBe(0);
  expect(open[0]!.shared.map((item) => item.src)).toEqual(['m/worker.jpg']);
  expect(calls).toEqual([]);
});

it('says so when a passing round has a sheet it cannot show', () => {
  decisions({ target: 'review/1410/01-idle.png', source: 'design/versus.html' });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(gate([card({ parity: report(true) })], ['role:ui'], () => undefined).size).toBe(0);
  expect(log).toHaveBeenCalledWith('PARITY-ADVICE dec_1: parity sheet is missing or outside the media roots');
  log.mockRestore();
});

it.each([
  ['a report that cannot be read', () => '/nonexistent/parity.json'],
  ['a failing report', () => report(false)],
])('still holds a screen with no design source that carries %s', (_, make) => {
  decisions({ target: 'review/1410/01-idle.png' });
  const open = [card({ parity: make() })];
  expect([...gate(open, ['role:ui'])]).toEqual(['dec_1']);
  expect(open).toEqual([]);
});

it('cards a passing round with mock | design | live first, then the worker media', () => {
  decisions({ target: 'review/1410/01-idle.png', source: 'design/versus.html' });
  const open = [card({ parity: report(true) })];
  expect(gate(open, ['role:ui']).size).toBe(0);
  expect(open[0]!.shared.map((item) => item.src)).toEqual(['m/parity-versus-play-390x844.png', 'm/worker.jpg']);
  expect(open[0]!.parity).toBeUndefined();
  expect(calls).toEqual([]);
});

it('files a mocked screen without a design source back for the design pass instead of carding it', () => {
  decisions({ target: 'review/1410/01-idle.png' });
  const open = [card()];
  gate(open, ['role:ui', 'design:approved']);
  expect(open).toEqual([]);
  expect(calls.map((call) => call.slice(0, 3))).toEqual([
    ['gh', 'issue', 'view'],
    ['gh', 'issue', 'edit'],
    ['decide.sh', 'og', '1410'],
  ]);
  expect(calls[1]).toContain('role:design');
});

it('routes a screen with no design source once, however often the page is built', () => {
  decisions({ target: 'review/1410/01-idle.png' });
  gate([card()], ['role:ui']);
  gate([card()], ['role:ui']);
  expect(calls.filter((call) => call[0] === 'decide.sh')).toHaveLength(1);
  expect(readFileSync(attention, 'utf8').match(/parity-gate og#1410/g)).toHaveLength(1);
});

it('does not gate a design pass round that has no approved design yet', () => {
  const open = [card()];
  gate(open, ['role:design']);
  expect(open).toHaveLength(1);
  expect(calls).toEqual([]);
});

it('reads the parity marker from a review Command', () => {
  const made = commandCard(
    'og',
    {
      decision_id: 'dec_2',
      question: 'Versus board',
      created_at: '2026-12-05T00:00:00Z',
      ticket: { identifier: '#1410' },
      context: { long_context_markdown: '<!-- gm-parity:/w/games/blobs/look/parity/versus-play/parity.json -->' },
      options: [{ id: 'approve', label: 'Looks good' }],
    },
    () => [],
  );
  expect(made.parity).toBe('/w/games/blobs/look/parity/versus-play/parity.json');
});

// The report is worker-written: a wrong shape or a self-contradicting verdict must never read as a match, put control
// characters on the page or abort the page build for every other card.
it('flags malformed, unpublished and self-contradicting reports with one-line reasons', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  decisions({ target: 'review/1410/01-idle.png', source: 'design/versus.html' });
  const path = report(true);
  const good = JSON.parse(readFileSync(path, 'utf8'));
  const cases: [unknown, string][] = [
    [
      { ...good, frames: [{ ...good.frames[0], parts: { scoreboard: { pass: false, error: 'gone\n- x' } } }] },
      'gone - x',
    ],
    [{ ...good, frames: [{ ...good.frames[0], image: { ...good.frames[0].image, pass: false } }] }, 'ssim'],
    [{ ...good, frames: [{ ...good.frames[0], parts: {} }] }, 'parity report fails'],
    [{ ...good, build: null }, 'not for a published build'],
    [
      { ...good, pass: false, errors: ['published build does not have verified HEAD provenance'] },
      'verified HEAD provenance',
    ],
    // gm design parity never writes pass: true beside an unverified build or errors; an edited report must not pass.
    [{ ...good, buildVerified: false }, 'parity report fails'],
    [{ ...good, errors: ['local dist changed during capture'] }, 'local dist changed'],
    [
      { ...good, frames: [{ pass: false, parts: { scoreboard: { pass: false, image: { ssim: 'x' } } } }] },
      'incomplete',
    ],
  ];
  cases.forEach(([body, reason], i) => {
    writeFileSync(path, JSON.stringify(body));
    const open = [card({ key: `dec_${i + 10}`, parity: path })];
    expect(() => gate(open, ['role:ui'])).not.toThrow();
    expect(open).toHaveLength(1);
    const advice = String(log.mock.calls.at(-1)![0]);
    expect(advice).toContain(`PARITY-ADVICE dec_${i + 10}: `);
    expect(advice).toContain(reason);
    expect(advice).not.toContain('\n');
  });
  log.mockRestore();
});

it('keeps building when a game has an unreadable decisions file', () => {
  mkdirSync(join(checkout, 'games', 'blobs', 'review'), { recursive: true });
  writeFileSync(join(checkout, 'games', 'blobs', 'review', 'decisions.json'), '{');
  const open = [card()];
  expect(() => gate(open, ['role:ui'])).not.toThrow();
  expect(open).toHaveLength(1);
});
