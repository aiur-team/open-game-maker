import { describe, expect, it } from 'vitest';

import { editorAssetCatalogueUrl, editorAssetReturnUrl } from './asset-picker-navigation';
import type { ControlContext } from './Inspector';

const context = {
  control: { id: 'hero.attack', widget: { kind: 'asset', assetKind: 'animation', rigId: 'rig:hero' } },
  targets: ['hero/1'],
} as unknown as ControlContext;

describe('editor asset catalogue navigation', () => {
  it('keeps the slot, selected entity, and editor branch in the return link', () => {
    const path = editorAssetCatalogueUrl('game', context, 'hero/1', '?mode=edit&v=branch&scene=2');
    const catalogue = new URL(path, 'https://example.test');
    expect(catalogue.pathname).toBe('/g/game/assets');
    expect(catalogue.searchParams.get('kind')).toBe('animation');
    expect(catalogue.searchParams.get('rigId')).toBe('rig:hero');
    expect(catalogue.searchParams.get('mode')).toBe('edit');
    expect(catalogue.searchParams.get('v')).toBe('branch');
    expect(catalogue.searchParams.get('scene')).toBe('2');
    const returnTo = editorAssetReturnUrl('game', catalogue.searchParams.get('returnTo'));
    const editor = new URL(returnTo!, 'https://example.test');
    expect(editor.pathname).toBe('/g/game');
    expect(Object.fromEntries(editor.searchParams)).toEqual({
      mode: 'edit',
      v: 'branch',
      scene: '2',
      assetPicker: 'hero.attack',
      assetPickerTarget: 'hero/1',
    });
  });

  it('rejects external, other-game, non-editor and incomplete return links', () => {
    for (const url of [
      'https://other.example/g/game?mode=edit&assetPicker=scene.music',
      '/g/other?mode=edit&assetPicker=scene.music',
      '/g/game?mode=play&assetPicker=scene.music',
      '/g/game?mode=edit',
    ])
      expect(editorAssetReturnUrl('game', url)).toBeUndefined();
  });

  it('retains live branch and room changes made while the catalogue is open', () => {
    const current = new URLSearchParams('mode=edit&v=new-branch&room=new-room&add=1&kind=music');
    const result = editorAssetReturnUrl(
      'game',
      '/g/game?mode=edit&v=old-branch&assetPicker=scene.music&assetPickerTarget=hero',
      current,
    );
    expect(Object.fromEntries(new URL(result!, 'https://example.test').searchParams)).toEqual({
      mode: 'edit',
      v: 'new-branch',
      room: 'new-room',
      assetPicker: 'scene.music',
      assetPickerTarget: 'hero',
    });
  });
});
