import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useAccessGrant } from './access-grant';

it('keeps one grant while access lasts and never brings one back', () => {
  const seen: string[] = [];
  const { result, rerender } = renderHook(({ scope, confirmed }) => useAccessGrant(scope, confirmed), {
    initialProps: { scope: 'ann' as string | undefined, confirmed: true },
  });
  const next = (scope: string | undefined, confirmed = true) => {
    rerender({ scope, confirmed });
    return result.current;
  };
  seen.push(result.current!);
  expect(next('ann')).toBe(seen[0]);
  expect(next('ann', false)).toBeUndefined();
  seen.push(next('ann')!);
  expect(next(undefined)).toBeUndefined();
  seen.push(next('ann')!, next('bob')!, next('ann')!);
  expect(new Set(seen).size).toBe(5);
  expect(seen.join()).not.toMatch(/ann|bob/u);
});
