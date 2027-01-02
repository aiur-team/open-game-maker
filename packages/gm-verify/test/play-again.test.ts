import { expect, it } from 'vitest';
import { markFinal } from '../app-capture/play-again';
import type { InputResult } from '../src/qa/input-check';

const result = (id: string, verdict: InputResult['verdict']): InputResult => ({ id, verdict, reason: 'r' });

it('calls a part lost only when it is not played again', () => {
  const results = [
    result('declared', 'pass'),
    result('mouse', 'fail'),
    result('keyboard', 'fail'),
    result('controller', 'inconclusive'),
    result('controller-top', 'inconclusive'),
  ];
  const lost = markFinal(results, new Set(['mouse']), new Set(['controller'])).filter(({ final }) => final);
  expect(lost.map(({ id }) => id)).toEqual(['keyboard', 'controller']);
});
