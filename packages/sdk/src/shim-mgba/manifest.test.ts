import { gameManifestSchema, type GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { GBA_CONTROL_BINDINGS, GBA_MENU_CONTROLS, withGbaKeypad } from './manifest.js';

const base = { inputs: { actions: {} } } as unknown as GameManifest;

describe('GBA keypad manifest', () => {
  it('gives a ROM with no input declarations every keypad action, keys and both control sets', () => {
    const manifest = withGbaKeypad(base);
    expect(Object.keys(manifest.inputs.actions).sort()).toEqual(
      ['a', 'b', 'down', 'l', 'left', 'move', 'r', 'right', 'select', 'start', 'up'].sort(),
    );
    expect(manifest.controlBindings).toEqual(GBA_CONTROL_BINDINGS);
    expect(manifest.inputs.controls?.menu).toEqual(GBA_MENU_CONTROLS);
    // The host draws icons, never letters: every button names a shared icon.
    for (const set of Object.values(manifest.inputs.controls ?? {})) {
      for (const button of set.buttons) expect(button.icon).toBeTruthy();
    }
  });

  it('keeps what the game declares over the defaults', () => {
    const gameplay = {
      layout: 'stick',
      stick: 'move',
      buttons: [{ action: 'a', icon: 'attack', label: 'Shoot', behavior: 'hold' }],
    } as const;
    const manifest = withGbaKeypad({
      ...base,
      inputs: { actions: {}, controls: { gameplay } },
      controlBindings: { KeyJ: 'a' },
    } as unknown as GameManifest);
    expect(manifest.inputs.controls?.gameplay).toEqual(gameplay);
    expect(manifest.inputs.controls?.menu).toEqual(GBA_MENU_CONTROLS);
    expect(manifest.controlBindings).toMatchObject({ KeyJ: 'a', KeyX: 'a' });
  });

  it('produces control sets the manifest contract accepts', () => {
    const controls = withGbaKeypad(base).inputs.controls!;
    const schema = gameManifestSchema.shape.inputs.shape.controls;
    expect(() => schema.parse(controls)).not.toThrow();
  });
});
