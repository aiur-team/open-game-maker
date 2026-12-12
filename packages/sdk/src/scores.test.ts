import { expect, it, vi } from 'vitest';

import { createScores } from './scores.js';

const points = { key: 'high', title: 'High score', unit: 'points', order: 'desc' } as const;
const time = { key: 'speed', title: 'Fastest time', unit: 'ms', order: 'asc' } as const;

it('rejects invalid values and unknown declared boards before making a request', () => {
  const scores = createScores({ capabilities: new Set() }, { boards: [points] });
  for (const value of [-5, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => scores.submit('high', { value })).toThrow(RangeError);
  }
  expect(() => scores.submit('speed', { value: 1 })).toThrow('unknown scoreboard: speed');
});

it('keeps draft scores isolated in memory, including lower-is-better boards and tied values', async () => {
  const toast = vi.fn();
  const submit = vi.fn();
  const scores = createScores(
    { capabilities: new Set(), scores: { submit, best: vi.fn(), top: vi.fn() } },
    { boards: [points, time], toast },
  );
  expect(await scores.best('speed')).toBeNull();
  await scores.submit('high', { value: 100 });
  await expect(scores.submit('high', { value: 300 })).resolves.toMatchObject({
    status: 'test',
    rank: 1,
    personalBest: true,
  });
  await expect(scores.submit('high', { value: 300 })).resolves.toMatchObject({
    rank: 2,
    personalBest: false,
  });
  await scores.submit('speed', { value: 202, player: 'Max' });
  await scores.submit('speed', { value: 200, player: 'Mia' });
  expect(await scores.best('high')).toMatchObject({ value: 300 });
  expect(await scores.top('speed', 1)).toEqual([{ value: 200, player: 'Mia', mine: true }]);
  expect(submit).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith('(test)');
});

it('uses the advertised host API for all persistent score calls', async () => {
  const accepted = { id: 'score_1', status: 'accepted', rank: 2, personalBest: true };
  const row = { value: 400, player: 'Mia' };
  const host = {
    capabilities: new Set(['host.scores']),
    scores: {
      submit: vi.fn().mockResolvedValue(accepted),
      best: vi.fn().mockResolvedValue(row),
      top: vi.fn().mockResolvedValue([row]),
    },
  };
  const scores = createScores(host);
  await expect(scores.submit('high', { value: 400 })).resolves.toEqual(accepted);
  await expect(scores.best('high', 'mine')).resolves.toEqual(row);
  await expect(scores.top('high', { limit: 4, scope: 'household' })).resolves.toEqual([row]);
  expect(host.scores.submit).toHaveBeenCalledWith('high', { value: 400 });
  expect(host.scores.best).toHaveBeenCalledWith('high', 'mine');
  expect(host.scores.top).toHaveBeenCalledWith('high', { limit: 4, scope: 'household' });
});
