import { expect, it } from 'vitest';
import { markFinal } from '../app-capture/play-again';
import type { InputResult } from '../src/qa/input-check';

const result = (id: string, verdict: InputResult['verdict']): InputResult => ({ id, verdict, reason: 'r' });

it('marks every part that did not pass, but no failure that is still to be played again', () => {
  const results = [
    result('declared', 'pass'),
    result('mouse', 'fail'),
    result('keyboard', 'fail'),
    result('controller', 'inconclusive'),
  ];
  const lost = markFinal(results, new Set(['mouse'])).filter(({ final }) => final);
  expect(lost.map(({ id }) => id)).toEqual(['keyboard', 'controller']);
});
