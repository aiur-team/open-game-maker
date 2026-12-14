import { describe, expect, it } from 'vitest';

import { feelSummary, numericProbes, pacingSummary, probeCsv, probePlotSvg } from '../src/probe-trace.js';
import { scenarioUrl } from '../src/run.js';

const rows = [
  { tick: 1, t: 0.5, deaths: 0, rewards: 0, attempt: 1, phase: 'idle' },
  { tick: 2, t: 1, deaths: 1, rewards: 1, attempt: 1, phase: 'wind,up' },
  { tick: 3, t: 2, deaths: 1, rewards: 1, attempt: 2, phase: 'active' },
  { tick: 4, t: 4, deaths: 3, rewards: 2, attempt: 2, phase: 'recover' },
];

describe('probe trace', () => {
  it('writes every probe per tick as CSV, quoting text that needs it', () => {
    expect(probeCsv(rows).split('\n').slice(0, 3)).toEqual([
      'tick,t,deaths,rewards,attempt,phase',
      '1,0.5,0,0,1,idle',
      '2,1,1,1,1,"wind,up"',
    ]);
  });

  it('plots one panel per numeric probe', () => {
    expect(numericProbes(rows)).toEqual(['deaths', 'rewards', 'attempt']);
    const svg = probePlotSvg(rows, ['deaths', 'rewards']);
    expect(svg.match(/<polyline/g)).toHaveLength(2);
    expect(svg).toContain('deaths 0..3');
  });

  it('reads deaths per attempt and the time between rewards from counters', () => {
    expect(pacingSummary(rows)).toEqual({
      seconds: 4,
      deaths: 3,
      attempts: 2,
      deathsPerAttempt: 1.5,
      rewards: 2,
      rewardGaps: [1, 3],
      meanRewardGap: 2,
      longestRewardGap: 3,
      missing: [],
    });
    expect(pacingSummary([{ tick: 1, t: 1 }]).missing).toEqual(['deaths', 'attempt', 'rewards']);
  });

  it('measures hit-stop windows in ticks and input latency to the first probe change', () => {
    const sample = (ms: number, tick: number, hitStop: number, swing: string) => ({
      ms,
      probes: { tick, hitStop, swing },
    });
    const feel = feelSummary(
      [
        sample(0, 1, 0, 'idle'),
        sample(16, 2, 0, 'idle'),
        sample(50, 4, 0, 'wind'),
        sample(66, 5, 3, 'hit'),
        sample(116, 8, 1, 'hit'),
        sample(133, 9, 0, 'hit'),
        sample(300, 19, 0, 'hit'),
      ],
      [20, 200],
    );
    expect(feel.hitStops).toEqual([4]);
    expect(feel.inputLatencyMs).toEqual([30]);
    expect(feel.medianInputLatencyMs).toBe(30);
    expect(feel.unanswered).toBe(1);
  });

  it('does not count a probe that was already changing as the input response', () => {
    const at = (ms: number, timer: number, swing: string) => ({ ms, probes: { tick: ms, timer, swing } });
    const feel = feelSummary(
      [at(0, 0, 'idle'), at(10, 1, 'idle'), at(20, 2, 'idle'), at(40, 3, 'idle'), at(70, 4, 'hit')],
      [25],
    );
    expect(feel.inputLatencyMs).toEqual([45]);
  });

  it('puts the scenario and seed on the game URL', () => {
    expect(scenarioUrl('http://127.0.0.1:1/?a=1', 'boss/phase-2', 7)).toBe(
      'http://127.0.0.1:1/?a=1&scenario=boss%2Fphase-2&seed=7',
    );
    expect(scenarioUrl('http://127.0.0.1:1/')).toBe('http://127.0.0.1:1/');
  });
});
