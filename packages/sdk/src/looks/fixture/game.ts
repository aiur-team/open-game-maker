import type { GameModule } from '@ogm/contracts';
import { z } from 'zod';

import { boot } from '../../core/boot.js';
import { startPhaser } from './phaser-scene.js';
import { startThree } from './three-scene.js';

export interface Figures {
  /** The colour a figure is drawn in now, as `[r, g, b]`. */
  pixel(figure: string): Promise<number[]>;
  /** A figure that appears during play. */
  spawn(): void;
  flash(on: boolean): void;
  extra?(): unknown;
  drop?(): number;
}
export type LooksGame = Figures & { applied: number };

/* A game that refuses every global it does not know, as one real game does. */
const designSchema = z.object({
  globals: z.record(z.string(), z.never()).default({}),
  entities: z.record(z.string(), z.unknown()).default({}),
});

const module: GameModule<z.infer<typeof designSchema>, object> = {
  manifest: {
    id: 'looks',
    sdk: '*',
    title: 'Looks',
    inputs: { actions: { go: 'button' } },
    presentation: { orientation: 'any', minLogical: { w: 640, h: 160 }, fit: 'fixed' },
    view: 'topdown',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    overrides: { aliases: {}, retired: [] },
  },
  designSchema,
  controls: [
    {
      id: 'look.things',
      label: 'Colours',
      scope: 'global',
      path: '/globals/look.things',
      default: {},
      widget: {
        kind: 'looks',
        kinds: [
          { id: 'scout', label: 'Scout', group: 'enemy', assets: ['t3:looks/scout'] },
          { id: 'hero', label: 'Hero', group: 'player' },
        ],
      },
    },
  ],
  mount: () =>
    Promise.resolve({
      applyDesign: () => {
        window.__looks.applied += 1;
        return 'live' as const;
      },
      serialize: () => ({ saveSchemaVersion: 1, data: {} }),
      restore: () => undefined,
      pause: () => undefined,
      resume: () => undefined,
      dispose: () => undefined,
      net: {
        spawn: () => undefined,
        despawn: () => undefined,
        snapshot: () => ({ tick: 0, state: {} }),
        applySnapshot: () => undefined,
        hud: () => ({}),
      },
    }),
};

const runtime = await boot(module, { hostOrigin: location.origin });
const parent = document.querySelector<HTMLElement>('#game')!;
const phaser = new URLSearchParams(location.search).get('engine') === 'phaser';
const figures = await (phaser ? startPhaser : startThree)(runtime, parent);
window.__looks = { ...figures, applied: 0 };
