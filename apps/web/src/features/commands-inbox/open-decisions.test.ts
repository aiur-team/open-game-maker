import { afterEach, describe, expect, it, vi } from 'vitest';

import { gameCases, openDecisions, shownDecisions } from './open-decisions';
import { CASES, GARDEN, HARBOUR, openDecision, type Case, type OpenPage } from './open-decisions.testing';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const titles = (commands: readonly { title: string }[]) => commands.map(({ title }) => title);
const source = (project: string) => ({ kind: 'source', project, source: 'requests' });
afterEach(() => vi.unstubAllEnvs());

describe('the package on the same answers as today', () => {
  /** Titles as listed, and what the package says is missing or disputed. A case that is not named lists as today. */
  const DIFFERENT: Partial<Record<Case, { titles: string[]; gaps?: object[] }>> = {
    'a repeated row': { titles: ['Gate', 'Sky'] },
    'a partial page': { titles: ['Gate'], gaps: [source(GARDEN)] },
    'two versions at once': {
      titles: ['Gate, changed'],
      gaps: [{ kind: 'conflict', link: expect.objectContaining({ project: GARDEN, revision: 1 }) }],
    },
    'a blocking decision before an older one': { titles: ['Gate', 'Sky'] },
  };
  it.each(Object.keys(CASES) as Case[])('%s', (name) => {
    const page: OpenPage = CASES[name];
    const result = openDecisions(page, NOW)!;
    expect(titles(result.commands)).toEqual(DIFFERENT[name]?.titles ?? titles(page.commands));
    expect(result.gaps).toEqual(DIFFERENT[name]?.gaps ?? []);
    // What an answer is sent with stays the very object the API gave.
    for (const command of result.commands) expect(page.commands).toContain(command);
  });
});

it('names a decision by its game, ticket and canonical id, never by an alias or its number', () => {
  const command = openDecision(1, 'Gate', { command_id: 'local-alias', review_number: 42 });
  const other = openDecision(3, 'Pier', { game_id: HARBOUR });
  expect(gameCases(GARDEN, { commands: [command, other] })).toEqual({
    complete: true,
    items: [
      {
        project: GARDEN,
        source: 'requests',
        object: JSON.stringify(['7', command.decision_id]),
        revision: 1,
        open: true,
        createdMs: Date.parse(command.opened_at),
      },
    ],
  });
});

it('keeps two games apart that hold the very same ticket and decision id', () => {
  const commands = [openDecision(1, 'Gate'), openDecision(1, 'Pier', { game_id: HARBOUR })];
  expect(titles(openDecisions({ commands }, NOW)!.commands)).toEqual(['Gate', 'Pier']);
});

it('keeps a decision whose time is unreadable or ahead of this device, after the others', () => {
  const commands = [
    openDecision(1, 'Unreadable', { opened_at: 'soon' }),
    openDecision(2, 'Ahead', { opened_at: '2027-01-01T00:00:00.000Z' }),
    openDecision(3, 'Gate'),
  ];
  expect(titles(openDecisions({ commands }, NOW)!.commands)).toEqual(['Gate', 'Unreadable', 'Ahead']);
});

describe('the switch', () => {
  const page: OpenPage = CASES['a blocking decision before an older one'];
  it("hands today's list on untouched while it is off", () => {
    expect(shownDecisions(page, NOW)).toBe(page.commands);
  });
  it('shows what the package lists while it is on', () => {
    vi.stubEnv('VITE_AIUR_OPEN_DECISIONS', '1');
    expect(titles(shownDecisions(page, NOW))).toEqual(['Gate', 'Sky']);
  });
  it("shows today's list for an answer the package can't hold", () => {
    vi.stubEnv('VITE_AIUR_OPEN_DECISIONS', '1');
    const odd = { commands: [openDecision(1, 'Gate', { version: 0 }), openDecision(2, 'Sky')] };
    expect(shownDecisions(odd, NOW)).toBe(odd.commands);
  });
  it.each<[string, Parameters<typeof openDecisions>[2]]>([
    [
      'throws',
      () => {
        throw new Error('broken');
      },
    ],
    ['denies', () => 'denied'],
    ['gives nothing', () => ({ rows: [], gaps: [] })],
    ['lists something else', () => ({ rows: [{ link: {} as never, ageMs: null }], gaps: [] })],
    ['answers in another shape', () => undefined as never],
  ])('gives no list when the package %s', (_what, broken) => {
    expect(openDecisions(page, NOW, broken)).toBeUndefined();
  });
});
