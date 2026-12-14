import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runVerify } from '../src/run.js';
import { serveStatic } from '../src/server.js';
import { simulate } from '../src/sim.js';

const STUB = fileURLToPath(new URL('../fixtures/stub-game/', import.meta.url));
const SOFTWARE = process.env.GM_VERIFY_SOFTWARE_GL === '1';

let server: Awaited<ReturnType<typeof serveStatic>>;
beforeAll(async () => {
  server = await serveStatic(STUB);
});
afterAll(async () => {
  await server.close();
});

const dir = () => mkdtempSync(join(tmpdir(), 'gm-probe-'));
const slots = () => ({ runtimeDir: dir() });

describe('probe traces against the stub game', () => {
  it('gm run --probe-trace writes probes() for every tick, inputs on their tick, in the scenario', async () => {
    const outDir = dir();
    const { report } = await runVerify({
      url: server.url,
      outDir,
      viewport: 'phone',
      tier: 'mobile',
      frame: 'bare',
      software: SOFTWARE,
      slots: slots(),
      readyTimeoutMs: 20_000,
      scenario: 'arena',
      seed: 9,
      probeTrace: 1,
      inputs: [{ t: 0.5, action: 'jump', phase: 'down', playerIndex: 0 }],
    });
    expect(report.error).toBeUndefined();
    expect(report.probeTrace).toBe('probe-trace.csv');
    const lines = readFileSync(join(outDir, 'probe-trace.csv'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(61);
    expect(lines[0]).toBe('tick,t,gameTick,gameT,alive,scenario,seed,deaths,rewards,lastAction');
    expect(lines[1]).toBe('1,0.017,1,17,true,arena,9,0,0,');
    expect(lines[31]).toMatch(/^31,0\.517,31,517,true,arena,9,0,1,jump$/);
  });

  it('gm sim writes a CSV, a plot and the pacing summary', async () => {
    const outDir = dir();
    const result = await simulate({
      url: server.url,
      outDir,
      seconds: 3.1,
      scenario: 'arena',
      seed: 1,
      probes: ['deaths', 'rewards'],
      software: SOFTWARE,
      slots: slots(),
      readyTimeoutMs: 20_000,
    });
    expect(result.ticks).toBe(186);
    expect(result.unchecked).toEqual([]);
    expect(result.plotted).toEqual(['deaths', 'rewards']);
    expect(result.pacing).toMatchObject({ deaths: 3, attempts: null, deathsPerAttempt: 3, rewards: 6 });
    expect(result.pacing.meanRewardGap).toBeCloseTo(0.5, 1);
    expect(readFileSync(join(outDir, 'sim.svg'), 'utf8').match(/<polyline/g)).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(outDir, 'sim.json'), 'utf8')).ticks).toBe(186);
  });

  it('gm sim fails when the build did not start the requested scenario', async () => {
    await expect(
      simulate({ url: server.url, outDir: dir(), seconds: 1, scenario: 'missing', software: SOFTWARE, slots: slots() }),
    ).rejects.toThrow('scenario "missing" is not declared by this build');
  });
});
