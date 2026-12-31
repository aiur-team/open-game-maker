import { expect, it, vi } from 'vitest';

import { editor } from '../src/hud.js';
import { Level } from '../src/scenes/Level.js';

const context = vi.hoisted(() => ({
  state: { tick: 0, players: new Map() },
  localPlayerIndex: 0,
}));
vi.mock('../src/game.js', () => ({ game: {}, getGameContext: () => context }));
vi.mock('@gm/sdk/camera', () => ({ createRig: vi.fn(), RigSet: class {} }));
vi.mock('phaser', () => ({ default: { Scene: class {} } }));

it('has the canvas HUD away while the game is edited', () => {
  const text = { visible: true, setText: () => text, setVisible: (value: boolean) => ((text.visible = value), text) };
  const level = new Level() as unknown as { hudText: typeof text; update: Level['update'] };
  level.hudText = text;
  let editing = true;
  editor.editing = () => editing;
  level.update(0, 16);
  expect(text.visible).toBe(false);
  editing = false;
  level.update(0, 16);
  expect(text.visible).toBe(true);
});
