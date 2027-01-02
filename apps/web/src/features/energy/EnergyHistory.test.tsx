import { render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { EnergyHistory, historyRuns } from './EnergyHistory';

const NOW = '2026-11-22T22:10:00.000Z';
const point = (hour: number, left: number | null, basis: 'reported' | 'estimate' | 'unknown' = 'reported') => ({
  at: new Date(Date.parse(NOW) + hour * 3_600_000).toISOString(),
  left,
  low: basis === 'estimate' && left !== null ? left - 5 : null,
  high: basis === 'estimate' && left !== null ? left + 5 : null,
  basis,
});
const points = [
  point(0, 50),
  point(1, 48),
  point(2, null, 'unknown'),
  point(3, 40),
  point(7, 30),
  point(8, 20, 'estimate'),
];

it('breaks the line at unknown points and missing hours, and splits reported from estimate', () => {
  expect(historyRuns(points).map(({ kind, points }) => [kind, points.map(({ left }) => left)])).toEqual([
    ['reported', [50, 48]],
    ['reported', [40]],
    ['reported', [30]],
    ['estimate', [20]],
  ]);
});

it('draws what was reported as lines and an estimate as its band', () => {
  const { container } = render(
    <EnergyHistory points={points} from={Date.parse(NOW)} to={Date.parse(NOW) + 8 * 3_600_000} />,
  );
  expect(container.querySelectorAll('.energy-spark-reported')).toHaveLength(3);
  expect(container.querySelectorAll('.energy-spark-band')).toHaveLength(1);
});
