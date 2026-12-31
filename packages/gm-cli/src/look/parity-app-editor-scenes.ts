import {
  at,
  boards,
  button,
  editor,
  EDITOR_MANIFEST,
  floor,
  listed,
  REFUSED,
  scene,
  type Piece,
} from './parity-app-editor.js';
import { pick, rest, timeout } from './parity-app-editor-game.js';
import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];

/** The boards' cards, each with its own picture: what it is, what it says, and the file. */
const card = (id: string, label: string, file = id) => {
  return { id, label, asset: pick(file), thumbnail: `media/editor/${file}.png` };
};
const theme = (label: string, ...items: object[]) => ({
  ...{ id: label.toLowerCase(), label, kind: 'assets' },
  items: items.length ? items : [card(`${label.toLowerCase()}-pot`, 'Pot', 'pot')],
  catalogue: { path: ['visual'] },
});
const often = ['Rarely', 'Sometimes', 'Often'].map((label) => ({ value: label.toLowerCase(), label }));
const [arena, map, sound] = EDITOR_MANIFEST.editorCategories as [object, { subcategories: object[] }, object];
const [scenes, , , ...others] = map.subcategories as [{ fields: { id: string }[] }, ...object[]];
/** The Map category of V2SceneNew, V2SceneFloors and V2SceneCrypt.dc.html. */
const manifest = {
  ...EDITOR_MANIFEST,
  editorCategories: [
    arena,
    {
      ...map,
      settings: { controls: ['music.menus'] },
      subcategories: [
        {
          ...scenes,
          fields: scenes.fields.map((field) =>
            field.id === 'chance' ? { ...field, kind: 'choice', options: often, default: 'often' } : field,
          ),
        },
        {
          ...{ id: 'floors-walls', label: 'Floors & walls', kind: 'assets', brush: true },
          items: [
            card('floor', 'Floor'),
            card('wall', 'Wall'),
            card('doorway', 'Doorway', 'wall-opening'),
            card('hole', 'Dig a hole', 'dirt'),
          ],
        },
        {
          ...{ id: 'set-dressing', label: 'Set dressing', kind: 'group' },
          subcategories: [
            theme('Cave'),
            theme(
              'Crypt',
              card('gravestone', 'Gravestone', 'gravestone-cross'),
              card('round-stone', 'Round stone', 'gravestone-round'),
              card('iron-fence', 'Iron fence'),
            ),
            theme('Mine'),
            theme('Decor'),
          ],
        },
        ...others,
      ],
    },
    sound,
  ],
};
const FILES = ['floor', 'wall', 'wall-opening', 'dirt', 'gravestone-cross', 'gravestone-round', 'iron-fence', 'pot'];
const media = Object.fromEntries(
  FILES.map((name) => [
    `/api/v1/artifacts/media/d/g_cellar/b_1/media/editor/${name}.png`,
    new BoardPicture(`${boards}/${name}.png`),
  ]),
);
/** The pool of V2SceneNew, and one scene that was only just started: its name is empty. */
const list = (pieces: readonly Piece[], name: string) => ({
  ...media,
  [`${at}/assets/allowlist`]: { assets: [] },
  [`${at}/assets/scope`]: { resolved: { packs: ['pack'], only: [], excluded: [] } },
  [`${at}/editor/scenes`]: {
    scenes: [
      listed('torch', 'Torch hall', { type: 'room', theme: 'cave', floors: [1, 4], chance: 'often' }),
      listed('new', name, {}, { inPool: false, updatedAt: '2026-11-20T13:00:00.000Z' }),
      listed('timber', 'Timber room', {}, { refused: REFUSED }),
    ],
  },
  get [`${at}/editor/scenes/new`]() {
    /* A card is placed as a model of the catalogue. None is placed here, so none is loaded. */
    const models = Object.fromEntries(FILES.map((name) => [pick(name), `data:,${name}`]));
    return { ...scene('new', pieces), models };
  },
});
/* The boards' floor. */
const ground = floor.filter(([, , y]) => y < 8);
const fenced: Piece[] = [...ground, ['iron-fence', 6, 7]];

/** V2SceneTry.dc.html: the game plays the scene, with its hero in it. */
const pieces: [file: string, left: number, top: number, width: number][] = [
  ...[...'140,170 92,194 188,194 140,218 236,218 188,242'.split(' ')].map((spot): (typeof pieces)[number] => {
    const [left, top] = spot.split(',').map(Number);
    return ['floor', left!, top!, 96];
  }),
  ['character-human', 208, 148, 56],
  ['iron-fence', 105, 160, 70],
  ['gravestone-round', 160, 186, 56],
  ['gravestone-cross', 254, 168, 60],
];
const line = 'rgba(242,234,214,.25) 1px,transparent 1px';
const played = `<style>
  html{height:844px;overflow:hidden;background:radial-gradient(ellipse at 50% 38%,#2a2738,#15131d 70%)}
  i{position:absolute;left:20px;right:20px;top:150px;height:400px;opacity:.35;background-size:56px 32px;
    background-image:linear-gradient(30deg,${line}),linear-gradient(150deg,${line})}
  img{position:absolute}
</style><i></i>${pieces
  .map(([file, left, top, width]) => {
    return `<img src="/frame-bootstrap${boards}/${file}.png" style="left:${left}px;top:${top}px;width:${width}px">`;
  })
  .join('')}`;

const opened = (page: Page) => page.getByRole('button', { name: 'Layers', exact: true }).waitFor(timeout);

/** A new scene, its floor, a piece carried onto it, and the game that plays it. */
export const SCENE_FIXTURES: Record<string, AppFixture> = {
  'editor-scene-new': editor(
    async (page) => {
      await opened(page);
      await page.locator('.ab-art canvas').first().waitFor(timeout);
      await rest(page);
      await page.getByRole('textbox', { name: 'Scene name' }).focus();
    },
    { manifest, get: list([], '') },
  ),
  'editor-scene-floors': editor(
    async (page) => {
      await opened(page);
      await button(page, 'Floors & walls').click(timeout);
      await button(page, 'Brush').click(timeout);
      await button(page, 'Floor').click(timeout);
      await page.mouse.move(332, 266, { steps: 3 });
      await page.locator('.ev-canvas .gst').waitFor(timeout);
    },
    { manifest, get: list(ground, 'Crypt hall') },
  ),
  'editor-scene-crypt': editor(
    async (page) => {
      await opened(page);
      await button(page, 'Set dressing').click(timeout);
      await button(page, 'Crypt').click(timeout);
      await button(page, 'Gravestone').hover(timeout);
      /* What is held sways; the design draws it at rest. */
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.mouse.down();
      /* A mouse points at the cell, and what it holds is under it. */
      await page.mouse.move(284, 242, { steps: 4 });
      await page.locator('.ev-canvas .gst').waitFor(timeout);
    },
    { manifest, get: list(fenced, 'Crypt hall') },
  ),
  'editor-scene-try': editor(
    async (page) => {
      await opened(page);
      await button(page, 'Try it').click(timeout);
      await page.locator('.ogm-board.ev[data-playing]').waitFor(timeout);
      await rest(page);
    },
    { manifest, get: list(fenced, 'Crypt hall'), played },
  ),
};
