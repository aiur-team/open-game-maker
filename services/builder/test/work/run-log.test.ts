import { appendFileSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createRunLogHistory,
  createWorkerActiveAt,
  createWorkerBusy,
  createWorkerStartedAt,
} from '../../src/work/run-log.js';
import { plainWords } from '../../src/work/run-log-words.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';
import { PLANTED, runLogFixture } from './run-log-fixture.js';

const ref = { repo: 'owner/game', issue: 12 };
const AT_LAST = '2026-12-18T11:20:00.000Z';
const dirs: string[] = [];
const fixture = () => {
  const dir = runLogFixture();
  dirs.push(dir);
  return dir;
};
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// #3518: a task's chat tells what its worker did across every run, in plain words, from the launcher's run logs.
describe('run log history', () => {
  it("tells every run's story in order, as messages and readable steps", async () => {
    const entries = await createRunLogHistory(fixture())(ref);
    expect(entries.map(({ kind, text }) => `${kind}: ${text.split('\n')[0]}`)).toEqual([
      'step: Started work',
      'message: I will make the jump higher. Token [hidden] stays private.',
      'step: Read src/jump.ts, src/tunables.ts',
      'step: Changed src/jump.ts',
      'step: Ran tests',
      expect.stringMatching(
        /^message: Tests pass\. Logs are in out\.log and notes\.txt; preview on https:\/\/\[hidden\]/,
      ),
      'step: Sent work for review',
      'step: Opened pull request #77',
      'step: Finished this run',
      'step: Picked up the work again',
      'message: Picking up the review notes.',
      'step: Pushed changes',
      'step: Marked the pull request ready for review',
      'step: This run stopped early',
    ]);
    const times = entries.map(({ at }) => at);
    expect([...times].sort()).toEqual(times);
    expect(times[1]).toBe('2026-12-18T10:00:03.000Z');
    // Codex lines carry no time: they sit inside their run's span.
    expect(times[10]! > '2026-12-18T11:00:00' && times[10]! < '2026-12-18T11:40:00').toBe(true);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
  });

  it('never returns a planted secret, host detail, prompt, reasoning or raw tool output', async () => {
    const text = JSON.stringify(await createRunLogHistory(fixture())(ref));
    for (const [name, value] of Object.entries(PLANTED)) expect(text, name).not.toContain(value);
    expect(text).not.toMatch(/\/home\/|\.aiur|ts\.net|hunter2/);
  });

  it('keeps ids stable as a running log grows, so a reader merges repeated reads', async () => {
    const dir = fixture();
    const read = createRunLogHistory(dir);
    const before = await read(ref);
    const run = join(dir, 'core-12', 'run-20261218T110000Z.jsonl');
    appendFileSync(
      run,
      '\n' + JSON.stringify({ type: 'item.completed', item: { id: 'i9', type: 'agent_message', text: 'Done.' } }),
    );
    const after = await read(ref);
    expect(after.map(({ id }) => id)).toEqual(expect.arrayContaining(before.map(({ id }) => id)));
    expect(after.some(({ text }) => text === 'Done.')).toBe(true);
  });

  it('keeps the time it first gave a line in a run that is still going, so pages stay put', async () => {
    const dir = fixture();
    // The Codex run has no end yet: its lines are placed by position across a span that grows with the clock.
    writeFileSync(
      join(dir, 'core-12', 'runs.tsv'),
      '20261218T100000Z\tcold\t2026-12-18T10:00:00Z\t2026-12-18T10:30:00Z\t0\tclaude:s\n',
    );
    const read = createRunLogHistory(dir);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-18T11:10:00Z'));
    const first = new Map((await read(ref)).map(({ id, at }) => [id, at]));
    clock.mockReturnValue(Date.parse('2026-12-18T13:00:00Z'));
    appendFileSync(
      join(dir, 'core-12', 'run-20261218T110000Z.jsonl'),
      '\n' + JSON.stringify({ type: 'item.completed', item: { id: 'i9', type: 'agent_message', text: 'Later.' } }),
    );
    const second = await read(ref);
    for (const { id, at } of second) if (first.has(id)) expect(at, id).toBe(first.get(id));
    const times = second.map(({ at }) => at);
    expect([...times].sort()).toEqual(times);
    expect(second.at(-1)?.text).toBe('Later.');
    clock.mockRestore();
  });

  it('reads a run still going without an end line, and nothing for another ticket or a missing folder', async () => {
    const dir = fixture();
    writeFileSync(
      join(dir, 'core-12', 'runs.tsv'),
      '20261218T100000Z\tcold\t2026-12-18T10:00:00Z\t2026-12-18T10:30:00Z\t0\tclaude:s\n',
    );
    const entries = await createRunLogHistory(dir)(ref);
    expect(entries.at(-1)?.text).toBe('Marked the pull request ready for review');
    expect(await createRunLogHistory(dir)({ repo: 'owner/game', issue: 13 })).toEqual([]);
    expect(await createRunLogHistory(join(dir, 'missing'))(ref)).toEqual([]);
    const other = await createRunLogHistory(dir)({ repo: 'owner/other', issue: 12 });
    expect(other.map(({ text }) => text)).toEqual(['Started work', 'Another repository']);
  });

  it('is served by the GitHub work runner only when given a run log folder', async () => {
    const github = fakeGitHub();
    const plain = createGitHubWorkRunner({ issues: github.client, request: github.request });
    expect(plain.history).toBeUndefined();
    const runner = createGitHubWorkRunner({
      issues: github.client,
      request: github.request,
      history: createRunLogHistory(fixture()),
    });
    expect((await runner.history!(ref)).length).toBe(14);
  });
});

it.each(['2026-12-18T10:30:00.000Z', '2026-12-18T10:30:00.825Z'])(
  'keeps the end of a run after a closing message recorded at %s',
  async (timestamp) => {
    const dir = fixture();
    appendFileSync(
      join(dir, 'core-12', 'run-20261218T100000Z.jsonl'),
      '\n' + JSON.stringify({ type: 'assistant', timestamp, message: { content: [{ type: 'text', text: 'Done.' }] } }),
    );
    const entries = await createRunLogHistory(dir)(ref);
    const end = entries.find(({ text }) => text === 'Finished this run')!;
    expect(Date.parse(end.at)).toBeGreaterThan(Date.parse(timestamp));
    expect(entries.find(({ text }) => text === 'Done.')?.at).toBe(timestamp);
  },
);

describe('plain words', () => {
  it('hides tokens, addresses and host paths but keeps ordinary words and repo paths', () => {
    expect(plainWords('Changed apps/web/src/features/worker-builds/TicketConversation.tsx in ~5 minutes')).toBe(
      'Changed apps/web/src/features/worker-builds/TicketConversation.tsx in ~5 minutes',
    );
    expect(plainWords('see ~/.config/ogm/env/api.env and /tmp/x/y.log and C:\\Users\\k\\a.txt')).toBe(
      'see api.env and y.log and a.txt',
    );
    expect(plainWords('push https://user:pass@github.com/o/r and 10.1.2.3:22')).toBe(
      'push https://github.com/o/r and [hidden]',
    );
    expect(plainWords('Authorization: Bearer abcdefghijklmnop123456')).not.toContain('abcdefghijklmnop123456');
    expect(plainWords('open file:///home/someone/.ssh/id_rsa and file:///tmp/x.png')).toBe('open id_rsa and x.png');
    expect(plainWords('cd /home/someone then /Users/someone/')).toBe('cd [hidden] then [hidden]');
    expect(plainWords('-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----')).toBe('[hidden]');
  });
});

it("gives a ticket's first run start since it was queued, finished or still going", async () => {
  const startedAt = createWorkerStartedAt(fixture());
  expect(await startedAt(ref)).toBe('2026-12-18T10:00:00.000Z');
  expect(await startedAt(ref, '2026-12-18T10:30:00.500Z')).toBe('2026-12-18T11:00:00.000Z');
  expect(await startedAt(ref, '2026-12-18T11:00:01.000Z')).toBeUndefined();
  // Only a run file so far: the launcher writes its table row when the run ends.
  expect(await startedAt({ repo: 'owner/other', issue: 12 })).toBe('2026-12-18T12:00:00.000Z');
});

it('says a worker is busy until the launcher closes its run, or the log went silent (#5211)', async () => {
  const dir = fixture();
  expect(await createWorkerBusy(dir)(ref)).toBe(false);
  // Only a run file so far: this run has not ended.
  const going = { repo: 'owner/other', issue: 12 };
  expect(await createWorkerBusy(dir)(going)).toBe(true);
  expect(await createWorkerBusy(dir, () => Date.now() + 2 * 60 * 60_000)(going)).toBe(false);
  expect(await createWorkerBusy(join(dir, 'missing'))(ref)).toBe(false);
});

it('says when a worker last wrote to the log of its open run, and nothing without one (#5195)', async () => {
  const dir = fixture();
  /* Its two runs, the newer one last active at AT_LAST; the other repository's ticket 12 was active later still. */
  const times = { 'run-20261218T100000Z': '2026-12-18T10:20:00.000Z', 'run-20261218T110000Z': AT_LAST };
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.jsonl'),
  )) {
    const at = new Date(Object.entries(times).find(([run]) => name.includes(run))?.[1] ?? '2026-12-18T13:00:00.000Z');
    utimesSync(join(dir, name), at, at);
  }
  const activeAt = createWorkerActiveAt(dir);
  // The launcher's table says that the newest run has ended, so nobody is at it.
  expect(await activeAt(ref)).toBeUndefined();
  const table = join(dir, 'core-12/runs.tsv');
  writeFileSync(table, `${readFileSync(table, 'utf8').split('\n')[0]}\n`);
  expect(await activeAt(ref)).toBe(AT_LAST);
  expect(await activeAt({ repo: 'owner/game', issue: 999 })).toBeUndefined();
  expect(await createWorkerActiveAt(join(dir, 'missing'))(ref)).toBeUndefined();
});
