/* Layout checks catch the failures a creator would hit in play: a stuck run, an unreachable goal, a key behind its lock. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { checkLayout, type LayoutDoc } from '../src/maps/check-layout.js';
import { gm, tempDir } from './helpers.js';

/** A small cyclic level: spawn -> hall, which loops through two arcs to the gate; the key lies on the long arc. */
function good(): LayoutDoc {
  return {
    spawn: 'camp',
    goal: 'shrine',
    rooms: ['camp', 'hall', 'short', 'long', 'cache', 'gate', 'shrine'].map((id) => ({ id })),
    connections: [
      { from: 'camp', to: 'hall' },
      { from: 'hall', to: 'short' },
      { from: 'short', to: 'gate' },
      { from: 'hall', to: 'long' },
      { from: 'long', to: 'cache' },
      { from: 'cache', to: 'gate', one_way: true },
      { from: 'gate', to: 'shrine', lock: 'k' },
    ],
    keys: [{ id: 'k', room: 'cache' }],
    landmarks: [{ id: 'tower', room: 'shrine', visible_from: ['camp', 'hall', 'gate'] }],
    beats: [
      { room: 'camp', intensity: 0 },
      { room: 'hall', intensity: 2 },
      { room: 'long', intensity: 4 },
      { room: 'cache', intensity: 1 },
      { room: 'gate', intensity: 3 },
      { room: 'shrine', intensity: 5 },
    ],
  };
}

const without = (doc: LayoutDoc, room: string): LayoutDoc => ({
  ...doc,
  rooms: doc.rooms!.filter((r) => r.id !== room),
  connections: doc.connections!.filter((e) => e.from !== room && e.to !== room),
});

describe('gm maps check', () => {
  it('passes a good level and routes its critical path through the key detour', () => {
    const report = checkLayout(good());
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.metrics).toMatchObject({
      loops: 1,
      critical_path: ['camp', 'hall', 'long', 'cache', 'gate', 'shrine'],
    });
  });

  it('fails a key that lies behind its own lock, which also strands the goal', () => {
    const errors = checkLayout({ ...good(), keys: [{ id: 'k', room: 'shrine' }] }).errors;
    expect(errors).toContain('key k is only reachable through its own lock');
    expect(errors).toContain('goal is unreachable from spawn');
  });

  it('fails a one-way drop past the key as a soft-lock', () => {
    // A one-way drop from hall straight to gate strands a player who has not fetched the key.
    const doc = without(good(), 'short');
    doc.connections = doc.connections!.map((e) => (e.from === 'hall' ? { ...e, one_way: true } : e));
    doc.connections.push({ from: 'hall', to: 'gate', one_way: true });
    expect(checkLayout(doc).errors.some((e) => e.startsWith('soft-lock'))).toBe(true);
  });

  it('warns on a tree layout and a landmark nobody sees from spawn', () => {
    const doc = without(good(), 'short');
    doc.landmarks = [{ id: 'tower', room: 'shrine', visible_from: ['gate'] }];
    const report = checkLayout(doc);
    expect(report.errors).toEqual([]);
    const joined = report.warnings.join(' ');
    expect(joined).toContain('no loop');
    expect(joined).toContain('fewer than two other rooms');
    expect(joined).toContain('visible from spawn');
  });

  it('warns when the critical path never rests', () => {
    const doc = good();
    doc.beats = doc.rooms!.map((r) => ({ room: r.id, intensity: 4 }));
    const joined = checkLayout(doc).warnings.join(' ');
    expect(joined).toContain('three tension peaks');
    expect(joined).toContain('never rests');
  });

  it('stops at a broken reference before searching', () => {
    const doc = good();
    doc.connections!.push({ from: 'hall', to: 'nowhere' });
    expect(checkLayout(doc).errors).toEqual(['connection 7 to "nowhere" is not a room']);
  });

  it('exits 1 on errors and 0 on warnings, so a worker can gate on it', async () => {
    const dir = tempDir('gm-layout-');
    writeFileSync(join(dir, 'good.layout.json'), JSON.stringify(good()));
    writeFileSync(join(dir, 'bad.layout.json'), JSON.stringify({ ...good(), keys: [{ id: 'k', room: 'shrine' }] }));
    const pass = await gm(['maps', 'check', 'good.layout.json'], { cwd: dir });
    expect(pass.code).toBe(0);
    expect(pass.out.at(-1)).toBe(
      'rooms=7 loops=1 dead_ends=0 critical=camp->hall->long->cache->gate->shrine share=0.86',
    );
    const fail = await gm(['maps', 'check', 'bad.layout.json', '--json'], { cwd: dir });
    expect(fail.code).toBe(1);
    expect(JSON.parse(fail.out.join('\n')).errors).toContain('goal is unreachable from spawn');
  });
});
