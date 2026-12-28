import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../skills/gm-build-order/scripts/order.mjs', import.meta.url));

/** aiur's planner is loaded from its own repository. Here a stand-in hands back what it was given. */
describe('gm-build-order planner', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'gm-order-'));
    writeFileSync(
      join(folder, 'readOrder.ts'),
      'export const readOrder = (value: unknown) => ({ ok: true, value });\n',
    );
    writeFileSync(
      join(folder, 'analyzeOrder.ts'),
      `export const analyzeOrder = (order: { edges: { to: string }[] }) =>
        order.edges.some(({ to }) => to === 'LOOP')
          ? { ok: false, path: 'edges', message: 'Cycle', cycle: ['A', 'LOOP', 'A'] }
          : { ok: true, waves: [], holds: [], conflicts: order };\n`,
    );
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  function run(pack: object) {
    const file = join(folder, 'graph.json');
    writeFileSync(file, JSON.stringify(pack));
    return spawnSync(process.execPath, [script, file, '--json'], { encoding: 'utf8', env: { OGM_AIUR_ORDER: folder } });
  }

  it('gives the planner every link of the pack, and leaves out headings that are no tickets', () => {
    const { status, stdout } = run({
      capstone: 'B',
      tickets: [
        { id: 'A', serializes_with: ['B'], gates: ['look'] },
        { id: 'B', depends_on: ['A'], suggested_after: ['A'], gates: ['look'] },
      ],
      contains: [
        { parent: 'feature:x', children: ['A'] },
        { parent: 'A', children: ['B'] },
      ],
    });
    expect(status).toBe(0);
    const { conflicts: order } = JSON.parse(stdout) as {
      conflicts: { revision: string; edges: object[]; gates: object[] };
    };
    expect(order.revision).toBe('1');
    expect(order.gates).toEqual([{ key: 'look' }]);
    expect(order.edges).toEqual([
      { kind: 'serializes_with', from: 'A', to: 'B' },
      { kind: 'gates', from: 'A', to: 'look' },
      { kind: 'depends_on', from: 'B', to: 'A' },
      { kind: 'suggested_after', from: 'B', to: 'A' },
      { kind: 'gates', from: 'B', to: 'look' },
      { kind: 'contains', from: 'A', to: 'B' },
    ]);
  });

  it('fails when the last ticket does not check everything', () => {
    const { status, stdout } = run({ capstone: 'B', tickets: [{ id: 'A' }, { id: 'B' }] });
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ unchecked: ['A'] });
  });

  it('fails without a last ticket that checks everything', () => {
    expect(run({ tickets: [{ id: 'A' }] })).toMatchObject({ status: 1, stdout: '' });
    expect(run({ capstone: 'C', tickets: [{ id: 'A' }] })).toMatchObject({ status: 1, stdout: '' });
  });

  it('fails with the chain of a cycle', () => {
    const { status, stderr } = run({ capstone: 'A', tickets: [{ id: 'A', depends_on: ['LOOP'] }] });
    expect(status).toBe(1);
    expect(stderr).toContain('A -> LOOP -> A');
  });
});
