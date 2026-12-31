import { inbox, type CasePage } from '@aiur/attention-inbox/inbox';
import { describe, expect, it } from 'vitest';

import { gameCases } from './open-decisions';
import { GARDEN, openDecision, type OpenPage } from './open-decisions.testing';

// One owner's scope, listed in both orders of the package. The app asks for neither yet: it keeps the API's order.
// `/me/commands` gives only open decisions from one source, so closures and forwarded rows are made up here.
type Pages = Partial<Record<'requests' | 'incidents', CasePage | 'forbidden'>>;
type Item = CasePage['items'][number];
const gate = openDecision(1, 'Gate');
const sky = openDecision(2, 'Sky', { blocking: true });
const page = (...commands: OpenPage['commands']) => gameCases(GARDEN, { commands });
const [skyItem] = page(sky).items as [Item];
const names = new Map([gate, sky].map((command) => [page(command).items[0]!.object, command.title]));
const name = ({ object, revision }: { object: string; revision: number }) => `${names.get(object)} ${revision}`;

function run(pages: Pages, order?: 'oldest-first' | 'blocking-first', limit = 10) {
  const sources = Object.keys(pages) as (keyof Pages)[];
  const readers = Object.fromEntries(sources.map((source) => [source, () => pages[source]!]));
  const result = inbox(
    { projects: [GARDEN], sources, nowMs: Date.parse('2026-12-20T12:00:00.000Z'), limit, ...(order ? { order } : {}) },
    readers,
  );
  if (result === 'denied') return result;
  return {
    rows: result.rows.map(({ link }) => name(link)),
    gaps: result.gaps.map((gap) => (gap.kind === 'conflict' ? `conflict ${name(gap.link)}` : gap.kind)),
  };
}
const forwarded: CasePage = { complete: true, items: [{ ...skyItem, proven: true, blocking: true }] };
const closed: Item = { ...skyItem, open: false };
const both = page(sky, gate);

type Listed = ReturnType<typeof run>;
const list = (rows: string[], ...gaps: string[]): Listed => ({ rows, gaps });
const cases: Record<string, { pages: Pages; limit?: number; oldest: Listed; blocking: Listed }> = {
  'a blocking decision newer than another': {
    pages: { requests: both },
    oldest: list(['Gate 1', 'Sky 1']),
    blocking: list(['Sky 1', 'Gate 1']),
  },
  'the same decision with conflicting flags': {
    pages: { requests: page(sky, { ...sky, blocking: false }, gate) },
    oldest: list(['Gate 1', 'Sky 1']),
    blocking: list(['Gate 1', 'Sky 1'], 'conflict Sky 1'),
  },
  'a verified closure of a blocking decision': {
    pages: { requests: { complete: true, items: [...both.items, closed] } },
    oldest: list(['Gate 1', 'Sky 1'], 'conflict Sky 1'),
    blocking: list(['Gate 1', 'Sky 1'], 'conflict Sky 1'),
  },
  'a newer revision that no longer blocks': {
    pages: { requests: page(sky, { ...sky, version: 2, blocking: false }, gate) },
    oldest: list(['Gate 1', 'Sky 1', 'Sky 2'], 'conflict Sky 1'),
    blocking: list(['Gate 1', 'Sky 1', 'Sky 2'], 'conflict Sky 1'),
  },
  'a newer revision that still blocks': {
    pages: { requests: page(sky, { ...sky, version: 2 }, gate) },
    oldest: list(['Gate 1', 'Sky 1', 'Sky 2'], 'conflict Sky 1'),
    blocking: list(['Sky 2', 'Gate 1', 'Sky 1'], 'conflict Sky 1'),
  },
  'a limit of one row': {
    pages: { requests: both },
    limit: 1,
    oldest: list(['Gate 1'], 'more'),
    blocking: list(['Sky 1'], 'more'),
  },
  'the same decision from two sources': {
    pages: { requests: both, incidents: forwarded },
    oldest: list(['Gate 1', 'Sky 1']),
    blocking: list(['Sky 1', 'Gate 1']),
  },
  'a forwarded row that alone says it blocks': {
    pages: { requests: page({ ...sky, blocking: false }, gate), incidents: forwarded },
    oldest: list(['Gate 1', 'Sky 1']),
    blocking: list(['Gate 1', 'Sky 1']),
  },
  'a partial page': {
    pages: { requests: gameCases(GARDEN, { commands: [sky, gate], unavailable: true }) },
    oldest: list(['Gate 1', 'Sky 1'], 'source'),
    blocking: list(['Gate 1', 'Sky 1'], 'source'),
  },
  'access revoked, with a forwarded copy left': {
    pages: { requests: 'forbidden', incidents: forwarded },
    oldest: list([]),
    blocking: list([]),
  },
  'access revoked everywhere': {
    pages: { requests: 'forbidden', incidents: 'forbidden' },
    oldest: 'denied',
    blocking: 'denied',
  },
};

describe.each(Object.entries(cases))('%s', (_name, { pages, limit, oldest, blocking }) => {
  it('oldest first', () => expect(run(pages, undefined, limit)).toEqual(oldest));
  it('blocking first', () => expect(run(pages, 'blocking-first', limit)).toEqual(blocking));
  it('back to the old order', () => {
    const before = run(pages, undefined, limit);
    run(pages, 'blocking-first', limit);
    expect(run(pages, undefined, limit)).toEqual(before);
    expect(run(pages, 'oldest-first', limit)).toEqual(before);
  });
});

it('hands on what the decision itself says, and nothing from a partial page', () => {
  expect(both.items.map(({ blocking }) => blocking)).toEqual([true, false]);
  const partial = gameCases(GARDEN, { commands: [sky], unavailable: true });
  expect(partial.items[0]).not.toHaveProperty('blocking');
});
