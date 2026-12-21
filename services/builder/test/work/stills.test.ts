import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { createStillReader } from '../../src/work/stills.js';

const ref = { repo: 'owner/game', issue: 12 };
const NOW = Date.parse('2026-12-21T15:00:00Z');
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function host() {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-stills-'));
  dirs.push(dir);
  const ticket = (name: string, workspace: string) => {
    const stills = join(dir, name, 'stills');
    mkdirSync(stills, { recursive: true });
    writeFileSync(join(dir, name, 'prepare.log'), `workspace=${workspace}\n`);
    return stills;
  };
  return { dir, ticket, read: createStillReader(dir, () => NOW) };
}
const save = (stills: string, name: string, facts: unknown, file = `${name}.png`) => {
  writeFileSync(join(stills, file), `bytes of ${name}`);
  writeFileSync(join(stills, `${name}.json`), typeof facts === 'string' ? facts : JSON.stringify(facts));
};

// #2955: the stills a ticket's workers took, with the time and lane the worker recorded.
describe('worker stills', () => {
  it('lists every folder of the ticket newest first and reads each picture by its id', async () => {
    const { ticket, read } = host();
    const core = ticket('core-12', '/home/w/owner/game/12');
    save(core, 'road', { capturedAt: '2026-12-21T13:41:00Z', lane: 'Road layout' });
    save(core, 'trees', { capturedAt: '2026-12-21T06:02:00-08:00', lane: ' Tree\nclusters ' }, 'trees.webp');
    save(ticket('og-12', '/home/w/owner/game/12'), 'road', { capturedAt: '2026-12-20T12:36:00Z', lane: 'Prototype' });
    const stills = await read.stills(ref);
    expect(stills).toEqual([
      { id: 'core-12.trees', at: '2026-12-21T14:02:00.000Z', lane: 'Tree clusters' },
      { id: 'core-12.road', at: '2026-12-21T13:41:00.000Z', lane: 'Road layout' },
      { id: 'og-12.road', at: '2026-12-20T12:36:00.000Z', lane: 'Prototype' },
    ]);
    expect(String(await read.stillImage(ref, 'core-12.trees'))).toBe('bytes of trees');
  });

  it("never reads another repository's or another ticket's stills", async () => {
    const { ticket, read } = host();
    const facts = { capturedAt: '2026-12-21T13:41:00Z', lane: 'Secret' };
    save(ticket('core-12', '/home/w/someone/private/12'), 'a', facts);
    save(ticket('core-13', '/home/w/owner/game/13'), 'b', facts);
    expect(await read.stills(ref)).toEqual([]);
    for (const id of ['core-12.a', 'core-13.b', 'core-13/stills/b', '../core-13.b', ''])
      await expect(read.stillImage(ref, id), id).rejects.toThrow('still not found');
  });

  it('skips a still without a real capture time and lane, keeping the rest', async () => {
    const { ticket, read } = host();
    const stills = ticket('core-12', '/home/w/owner/game/12');
    const capturedAt = '2026-12-21T13:41:00Z';
    save(stills, 'good', { capturedAt, lane: 'Road' });
    save(stills, 'untimed', { lane: 'Road' });
    save(stills, 'zoneless', { capturedAt: '2026-12-21T13:41:00', lane: 'Road' });
    save(stills, 'future', { capturedAt: '2026-12-22T13:41:00Z', lane: 'Road' });
    save(stills, 'laneless', { capturedAt, lane: ' ' });
    save(stills, 'essay', { capturedAt, lane: 'x'.repeat(61) });
    save(stills, 'broken', '{"capturedAt":');
    save(stills, 'null', 'null');
    writeFileSync(join(stills, 'no-image.json'), JSON.stringify({ capturedAt, lane: 'Road' }));
    writeFileSync(join(stills, 'no-facts.png'), 'x');
    expect((await read.stills(ref)).map(({ id }) => id)).toEqual(['core-12.good']);
  });

  it('refuses links out of the stills folder', async () => {
    const { dir, ticket, read } = host();
    writeFileSync(join(dir, 'private.key'), 'host secret');
    const stills = ticket('core-12', '/home/w/owner/game/12');
    const facts = JSON.stringify({ capturedAt: '2026-12-21T13:41:00Z', lane: 'Road' });
    symlinkSync(join(dir, 'private.key'), join(stills, 'soft.png'));
    writeFileSync(join(stills, 'soft.json'), facts);
    linkSync(join(dir, 'private.key'), join(stills, 'hard.png'));
    writeFileSync(join(stills, 'hard.json'), facts);
    await expect(read.stillImage(ref, 'core-12.soft')).rejects.toThrow();
    await expect(read.stillImage(ref, 'core-12.hard')).rejects.toThrow('invalid still file');

    // The whole folder pointing at another ticket's is no better.
    const other = ticket('core-13', '/home/w/owner/game/13');
    save(other, 'b', JSON.parse(facts));
    mkdirSync(join(dir, 'og-12'));
    writeFileSync(join(dir, 'og-12', 'prepare.log'), 'workspace=/home/w/owner/game/12\n');
    symlinkSync(other, join(dir, 'og-12', 'stills'));
    expect((await read.stills(ref)).filter(({ id }) => id.startsWith('og-12'))).toEqual([]);
    await expect(read.stillImage(ref, 'og-12.b')).rejects.toThrow('still not found');
  });

  it('reads no stills when the ticket or the folder has none', async () => {
    const { dir, read } = host();
    expect(await read.stills(ref)).toEqual([]);
    mkdirSync(join(dir, 'core-12'));
    writeFileSync(join(dir, 'core-12', 'prepare.log'), 'workspace=/home/w/owner/game/12\n');
    expect(await read.stills(ref)).toEqual([]);
    expect(await createStillReader(join(dir, 'missing')).stills(ref)).toEqual([]);
  });

  it('reaches readers through the work runner, only when the host keeps stills', async () => {
    const { ticket, read } = host();
    save(ticket('core-12', '/home/w/owner/game/12'), 'road', { capturedAt: '2026-12-21T13:41:00Z', lane: 'Road' });
    const github = { issues: {} as never, request: vi.fn() };
    const runner = createGitHubWorkRunner({ ...github, stills: read });
    expect(await runner.stills!(ref)).toHaveLength(1);
    expect(String(await runner.stillImage!(ref, 'core-12.road'))).toBe('bytes of road');
    expect(createGitHubWorkRunner(github).stills).toBeUndefined();
  });
});
