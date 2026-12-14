import { describe, expect, it } from 'vitest';
import { authoredAssetChoices, countAdjustChoices, emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';

it('retains authored selections and explicit exclusions when generated assets are disabled', () => {
  expect(
    authoredAssetChoices(
      { authored: 'want', generated: 'want', excluded: 'avoid', unknown: 'want' },
      new Map([
        ['authored', false],
        ['generated', true],
        ['excluded', true],
      ]),
    ),
  ).toEqual({ authored: 'want', excluded: 'avoid' });
});

describe('Adjust selections', () => {
  it('keeps independent set, pack and asset choices through changes', () => {
    const initial = emptyAdjustSelection();
    const wanted = toggleAdjustChoice(initial, 'set', 'shared', 'want');
    const withPack = toggleAdjustChoice(wanted, 'pack', 'shared', 'avoid');
    const withAsset = toggleAdjustChoice(withPack, 'asset', 'a', 'want');
    expect(initial).toEqual({ set: {}, pack: {}, asset: {} });
    expect(withAsset).toEqual({ set: { shared: 'want' }, pack: { shared: 'avoid' }, asset: { a: 'want' } });
    expect(countAdjustChoices(withAsset)).toEqual({ want: 2, avoid: 1 });
  });

  it('replaces an opposite choice and clears a repeated choice', () => {
    const wanted = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'a', 'want');
    const avoided = toggleAdjustChoice(wanted, 'asset', 'a', 'avoid');
    const cleared = toggleAdjustChoice(avoided, 'asset', 'a', 'avoid');
    expect(avoided.asset).toEqual({ a: 'avoid' });
    expect(cleared.asset).toEqual({});
    expect(countAdjustChoices(cleared)).toEqual({ want: 0, avoid: 0 });
  });

  it('treats an identifier matching an object prototype key as ordinary data', () => {
    const selected = toggleAdjustChoice(emptyAdjustSelection(), 'asset', '__proto__', 'want');
    expect(selected.asset['__proto__']).toBe('want');
    expect(countAdjustChoices(selected)).toEqual({ want: 1, avoid: 0 });
  });
});
