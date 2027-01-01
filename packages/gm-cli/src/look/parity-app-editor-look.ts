import { BoardPicture, type AppFixture } from './parity-app-logo.js';
import { cellar, filled } from './parity-app-editor-arena.js';
import { control, gameEditor, options, rest, slider, timeout, type BoardGame } from './parity-app-editor-game.js';

/** prototypes/ui/editor-look: the arena has a light, and golden hour is the look it has now. */
const FILES = '/prototypes/ui/editor-look/assets';
const GOLD = ';filter:sepia(.35) saturate(1.5) hue-rotate(-12deg) brightness(.92)';
const BUILD = '/api/v1/artifacts/media/d/cellar/b_01BX5ZZKBKACTAV9WEVGEMMVRZ/media/editor';
const light = (grade: object) => ({
  version: 1,
  lighting: {
    ambient: { color: '#ffc982', intensity: 0.55 },
    grade: { temperature: 0, saturation: 1, contrast: 1, ...grade },
    lights: [
      {
        ...{ id: 'torch', x: 0, y: 0, radius: 2.4, color: '#ff9a3c', intensity: 0.7 },
        flicker: { amount: 0.3, rate: 7, seed: 3 },
      },
    ],
  },
  focus: { mode: 'tiltShift', target: 'player', smoothing: 0.15, strength: 0.3, range: 0.4 },
});
const look = (label: string, temperature: number, saturation: number, intensity = 0.55) => {
  const id = label.toLowerCase().replace(' ', '-');
  const hd2d = { lighting: { ambient: { intensity }, grade: { temperature, saturation } } };
  return { id, label, values: {}, picture: `media/editor/look-${id}.jpg`, hd2d };
};
const looks = [
  look('Noon', 0, 0.8, 0.9),
  look('Golden hour', 0.5, 1.4),
  look('Night', -0.6, 0.8, 0.2),
  look('Fog', 0, 0.45),
];
const manifest = cellar.manifest as unknown as { editorCategories: { subcategories: object[] }[]; controls: object[] };
const [arena, ...others] = manifest.editorCategories;
const [monsters, ...chips] = arena!.subcategories;
const released = { schemaVersion: 1, globals: {}, entities: {} };
const golden = light({ temperature: 0.5, saturation: 1.4 });
const lit: BoardGame = {
  ...cellar,
  manifest: {
    ...manifest,
    controls: [
      ...manifest.controls,
      control('look.zoom', 'Zoom', slider(0.5, 2, '×', 0.1), 1.1),
      control('look.pixels', 'Pixels', { kind: 'choice', options: options('Off', 'Soft', 'Crisp') }, 'crisp'),
      control('look.scenes', 'Light', { kind: 'hd2d' }, {}),
    ],
    editorCategories: [
      {
        ...arena!,
        subcategories: [
          monsters,
          {
            id: 'look',
            label: 'Look',
            icon: 'sun',
            kind: 'look',
            controls: ['look.zoom', 'look.pixels'],
            presets: looks,
          },
          ...chips,
        ],
      },
      ...others,
    ],
  } as never,
  pictures: {
    390: { file: `${FILES}/scene-390x844.jpg`, css: filled(390, 844) + GOLD },
    844: {
      file: `${FILES}/scene-844x390.jpg`,
      css: `left:-200px;top:0;width:1044px;height:390px;object-fit:cover${GOLD}`,
    },
    1440: { file: `${FILES}/gc-desktop.jpg`, css: filled(1440, 900) + GOLD },
  },
  placed: undefined,
  hd2d: { id: 'arena', doc: golden, base: light({}) },
  design: {
    doc: { ...released, globals: { 'look.scenes': { arena: golden } } },
    released,
    overrides: ['look.scenes@global'],
  },
  get: {
    ...cellar.get,
    ...Object.fromEntries(
      ['cat-gc-arena.jpg', 'cat-gc-map.jpg', ...looks.map(({ id }) => `look-${id}.jpg`)].map((file) => [
        `${BUILD}/${file.replace('cat-gc-', '')}`,
        new BoardPicture(`${FILES}/${file}`),
      ]),
    ),
  },
};

export const LOOK_FIXTURES: Record<string, AppFixture> = {
  'editor-look': gameEditor(lit, async (page) => {
    await page.getByRole('button', { name: 'Look', exact: true }).click(timeout);
    await page.getByRole('slider', { name: 'Warmth' }).waitFor(timeout);
    await rest(page);
  }),
};
