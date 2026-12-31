import { BoardPicture, type AppFixture } from './parity-app-logo.js';
import { cellar, filled, placeBrute } from './parity-app-editor-arena.js';
import { control, gameEditor, NO_TURNS, rest, slider, timeout, type BoardGame } from './parity-app-editor-game.js';

/** V2SettingsMap.dc.html: another part of the game's own picture, and a torch out of view that was changed. */
const map: BoardGame = {
  ...cellar,
  pictures: {
    ...cellar.pictures,
    390: {
      file: 'ev2/gc-desktop.jpg',
      css: `${filled(390, 844)};object-position:40% 50%`,
    },
  },
  design: {
    doc: torch(false),
    released: torch(true),
    overrides: ['map.torches@torch'],
  },
};
function torch(isLit: boolean) {
  const entity = { id: 'torch', prefab: 'torch', transform: { position: [0, 0, 0] }, props: { 'map.torches': isLit } };
  return { schemaVersion: 1, globals: {}, entities: { torch: entity } };
}

const BRUTE = 'ev2/goblin-brute.png';
/** V2PlaceDrag.dc.html and the three boards after it. The game runs under the message bar, as on
    V2PlacePlay, and draws the ring under the thing itself. */
const place: BoardGame = {
  ...cellar,
  manifest: { ...cellar.manifest, capabilities: ['safe-area'] } as never,
  editor: ['action', 'arena', 'pick', 'rings', 'track'],
  placed: { 390: { at: [257, 260.7], file: BRUTE, css: 'left:221px;top:175.4px;width:72px' } },
  played: { 390: { file: BRUTE, css: 'left:228px;top:200px;width:72px' } },
};
/** The brute of V2PlaceDrop can be turned. */
const turns: BoardGame = { ...place, manifest: { ...place.manifest, gizmos: { brute: ['rotateYaw'] } } as never };

/** prototypes/ui/editor-find: its things stand in a level, with the stand-ins of its own folder for pictures. */
const FIND = '/prototypes/ui/editor-find/assets';
const kinds = [
  ['goblin-scout', 'Goblin Scout', 6],
  ['goblin-brute', 'Goblin Brute', 3],
  ['goblin-chief', 'Goblin Chief', 1],
  ['chest', 'Chest', 2],
  ['gravestone-round', 'Gravestone', 4],
  ['table', 'Table', 1],
] as const;
const given: Record<string, object> = {
  'goblin-brute-2': { name: 'Gatekeeper', tags: ['has-key'] },
  'chest-1': { tags: ['opens-with-key'] },
  'chest-2': { tags: ['opens-with-key'] },
};
const standing = kinds.flatMap(([prefab, , count]) =>
  Array.from({ length: count }, (_, index) => {
    const id = `${prefab}-${index + 1}`;
    const props = { pose: { position: [index, 0, 0] }, ...(given[id] ? { thing: given[id] } : {}) };
    return [id, { id, prefab, level: 'yard', origin: 'creator', props }] as const;
  }),
);
const picture = (file: string) => new BoardPicture(`${FIND}/${file}`);
const media = '/api/v1/artifacts/media/d/cellar/b_01BX5ZZKBKACTAV9WEVGEMMVRZ/media/editor';
const [arena, ...others] = (cellar.manifest as unknown as { editorCategories: { subcategories: object[] }[] })
  .editorCategories;
const level: BoardGame = {
  ...cellar,
  manifest: {
    ...cellar.manifest,
    editor: {
      tags: [
        { id: 'has-key', label: 'Has the key' },
        { id: 'opens-with-key', label: 'Opens with the key' },
      ],
    },
    editorCategories: [
      {
        ...arena!,
        canvas: 'level',
        subcategories: [
          {
            ...{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets' },
            items: kinds.slice(0, 3).map(([id, label]) => ({ id, label, thumbnail: `media/editor/${id}.png` })),
          },
          {
            ...{ id: 'items', label: 'Items', icon: 'flask', kind: 'assets' },
            items: kinds.slice(3).map(([id, label]) => ({ id, label, thumbnail: `media/editor/${id}.png` })),
          },
          ...arena!.subcategories.slice(2),
        ],
      },
      ...others,
    ],
  } as never,
  pictures: {
    390: { file: `${FIND}/scene-390x844.jpg`, css: filled(390, 844) },
    844: {
      file: `${FIND}/scene-844x390.jpg`,
      css: 'left:-200px;top:0;width:1044px;height:390px;object-fit:cover',
    },
    1280: { file: `${FIND}/gc-desktop.jpg`, css: filled(1280, 800) },
  },
  design: (() => {
    const doc = { schemaVersion: 1, globals: {}, entities: Object.fromEntries(standing) };
    return { doc, released: doc, overrides: [] };
  })(),
  get: {
    ...cellar.get,
    ...Object.fromEntries(kinds.map(([id]) => [`${media}/${id}.png`, picture(`${id}.png`)])),
    [`${media}/arena.jpg`]: picture('cat-gc-arena.jpg'),
    [`${media}/map.jpg`]: picture('cat-gc-map.jpg'),
  },
};
/** The one goblin that the prototype's picture shows, by the width of the screen. */
const SPOT: Record<number, string> = {
  390: 'left:212px;top:150px;width:76px;height:76px',
  844: 'left:330px;top:170px;width:84px;height:84px',
  1280: 'left:300px;top:330px;width:130px;height:130px',
};
/** prototypes/ui/editor-chat-context: a brute stands in the arena, by the corner and the size of its box. The game's
    agent takes what is selected along with a message. */
const CHAT = '/prototypes/ui/editor-chat-context/assets';
const BOX = { 390: [212, 186, 90], 844: [330, 150, 90], 1280: [300, 330, 150] } as const;
const HEIGHT = { 390: 844, 844: 390, 1280: 800 } as const;
const widths = [390, 844, 1280] as const;
type Boxes = Record<keyof typeof BOX, readonly [left: number, top: number, size: number]>;
const foot = (width: keyof typeof BOX, boxes: Boxes = BOX): [x: number, y: number] => {
  const [left, top, size] = boxes[width];
  return [left + size / 2, top + 0.83 * size];
};
const standsAt = (boxes: Boxes, assets: string): BoardGame['placed'] =>
  Object.fromEntries(
    widths.map((width) => {
      const [left, top, size] = boxes[width];
      const css = `left:${left + size / 10}px;bottom:${HEIGHT[width] - top - size + 10}px;width:${size * 0.8}px`;
      return [width, { at: foot(width, boxes), file: `${assets}/goblin-brute.png`, css }];
    }),
  );
const sized = (chip: object) => ('items' in chip ? { ...chip, size: [0.15, 2.65] } : chip);
const chats: BoardGame = {
  ...turns,
  design: undefined,
  pictures: {
    390: { file: `${CHAT}/scene-390x844.jpg`, css: filled(390, 844) },
    844: { file: `${CHAT}/scene-844x390.jpg`, css: 'left:-200px;top:0;width:1044px;height:390px;object-fit:cover' },
    1280: { file: `${CHAT}/gc-desktop.jpg`, css: filled(1280, 800) },
  },
  placed: standsAt(BOX, CHAT),
  get: {
    ...cellar.get,
    '/api/v1/games/cellar/conversation/messages': { ...NO_TURNS, takes: ['context'] },
    ...Object.fromEntries(
      ['goblin-scout.png', 'goblin-brute.png', 'goblin-chief.png', 'cat-gc-arena.jpg', 'cat-gc-map.jpg'].map((file) => [
        `${media}/${file.replace('cat-gc-', '')}`,
        new BoardPicture(`${CHAT}/${file}`),
      ]),
    ),
  },
};
/** prototypes/ui/editor-properties: the third of twelve brutes in a level, with a value of its own and two tags. */
const ONE = '/prototypes/ui/editor-properties/assets';
const third = 'brute-3';
const SPOTS: Boxes = { ...BOX, 390: [212, 150, 90] };
const brute = (id: string, health: number) => ({
  ...{ id, prefab: 'goblin-brute', level: 'yard', origin: 'creator' },
  props: {
    pose: id === third ? { position: [12, 0, 7] } : { position: [0, 0, 0] },
    'goblin.health': health,
    ...(id === third ? { thing: { tags: ['has-key'] } } : id === 'brute-1' ? { thing: { tags: ['Gate'] } } : {}),
  },
});
const brutes = (health: number) => ({
  ...{ schemaVersion: 1, globals: {} },
  entities: Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => `brute-${index + 1}`).map((id) => [
      id,
      brute(id, id === third ? health : 4),
    ]),
  ),
});
const ones: BoardGame = {
  ...level,
  manifest: {
    ...level.manifest,
    editor: { tags: [{ id: 'has-key', label: 'Has the key' }] },
    gizmos: { 'goblin-brute': ['rotateYaw', 'elevate'] },
    editorCategories: (
      level.manifest as unknown as { editorCategories: { subcategories: object[] }[] }
    ).editorCategories.map((category, at) =>
      at ? category : { ...category, subcategories: category.subcategories.map(sized) },
    ),
    controls: [
      {
        ...control('goblin.health', 'Health', slider(0, 20), 4),
        ...{ scope: 'instance', path: '/props/goblin.health' },
      },
    ],
  } as never,
  editor: ['action', 'arena', 'rings', 'track'],
  pictures: {
    390: { file: `${ONE}/scene-390x844.jpg`, css: filled(390, 844) },
    844: { file: `${ONE}/scene-844x390.jpg`, css: 'left:-200px;top:0;width:1044px;height:390px;object-fit:cover' },
    1280: { file: `${ONE}/gc-desktop.jpg`, css: filled(1280, 800) },
  },
  placed: standsAt(SPOTS, ONE),
  design: { doc: brutes(6), released: brutes(4), overrides: [`goblin.health@${third}`] },
};
const talks = (before: AppFixture['arrive']) =>
  gameEditor(chats, async (page) => {
    await before(page);
    await placeBrute(page, ...foot(page.viewportSize()!.width as keyof typeof BOX));
    await page.getByRole('group', { name: 'From the editor' }).getByText('Goblin Brute').waitFor(timeout);
    await page.locator('.hdl.msg').waitFor(timeout);
    /* The drawing has it without the step that put it there, and without its values. */
    await page.getByRole('button', { name: 'Remove 1 change' }).click(timeout);
    const values = page.locator('.ev .rp .sect .hd .gb.round');
    if (await values.isVisible()) await values.click(timeout);
    await rest(page);
  });
const finds = (then: AppFixture['arrive']) =>
  gameEditor(level, async (page) => {
    const [src, css] = [`/frame-bootstrap${FIND}/goblin-brute.png`, SPOT[page.viewportSize()!.width]!];
    await page
      .frames()
      .at(-1)!
      .evaluate(
        ([src, css]) => {
          const image = Object.assign(new Image(), { src, style: `${css};object-fit:contain` });
          document.body.append(image);
          return image.decode();
        },
        [src, css] as const,
      );
    await page.getByRole('button', { name: 'Edit', exact: true }).last().click(timeout);
    await page.getByRole('region', { name: 'Placed' }).waitFor(timeout);
    await then(page);
    await rest(page);
  });
/** A thing that is tapped with Edit in the hand. The game shows it: its picture is not one of the arena's. */
const changes = (then: AppFixture['arrive']) =>
  gameEditor(ones, async (page) => {
    await page.getByRole('button', { name: 'Edit', exact: true }).last().click(timeout);
    const placed = page.getByRole('region', { name: 'Placed' });
    await placed.getByRole('button', { name: 'Show each Goblin Brute', exact: true }).click(timeout);
    /* Once selects it and moves the game to where it is in sight, twice opens its values. */
    const row = placed.getByRole('button', { name: /^Goblin Brute 3/ });
    for (const _ of ['select', 'open']) await row.click(timeout);
    await page.getByRole('button', { name: 'Name: Goblin Brute 3' }).waitFor(timeout);
    /* All the way out, the game is back where it was. */
    await page.mouse.move(...foot(page.viewportSize()!.width as keyof typeof BOX, SPOTS));
    await page.mouse.wheel(0, 400);
    await page
      .frames()
      .at(-1)!
      .evaluate(() => {
        for (const image of document.images) image.hidden = false;
      });
    await then(page);
    await rest(page);
  });

/** The gear of the map, and a monster from its card into the game. */
export const PLACE_FIXTURES: Record<string, AppFixture> = {
  'editor-chat': talks(async () => {}),
  'editor-chat-asset': talks(async (page) => {
    const card = page.locator('.ev .tiles').getByRole('button', { name: 'Goblin Chief', exact: true });
    await card.click(timeout);
    await page.locator('.ev .ab-tools').getByRole('button', { name: 'Attach to the chat' }).click(timeout);
    await card.click(timeout);
  }),
  'editor-find': finds(async () => {}),
  'editor-find-tag': finds((page) => page.getByRole('textbox', { name: 'Find what is placed' }).fill('key', timeout)),
  'editor-one': changes(async () => {}),
  'editor-one-all': changes((page) => page.getByRole('button', { name: 'All 12', exact: true }).click(timeout)),
  'editor-settings-map': gameEditor(map, async (page) => {
    await page.getByRole('button', { name: 'Map', exact: true }).click(timeout);
    await page.getByRole('button', { name: 'Settings', exact: true }).click(timeout);
    await page.getByRole('slider', { name: 'Floor shown' }).waitFor(timeout);
    await rest(page);
    /* The words of a chip stand on half a pixel, which rounds by where they were painted before the drawer grew. */
    await page.locator('.ev .ab-facets').evaluate((chips: HTMLElement) => {
      chips.style.display = 'none';
      void chips.offsetHeight;
      chips.style.display = '';
    });
  }),
  'editor-place-drag': gameEditor(place, async (page) => {
    const card = page.locator('.ev .tiles').getByRole('button', { name: 'Goblin Brute', exact: true });
    await card.hover(timeout);
    /* What is held sways; the design draws it at rest. */
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.down();
    /* A mouse points at the spot, and what it holds is under it. */
    await page.mouse.move(256, 261, { steps: 4 });
    await page.locator('.ev-canvas .gst').waitFor(timeout);
  }),
  'editor-place-drop': gameEditor(turns, async (page) => {
    await placeBrute(page, 257, 261);
    await page.locator('.hdl.msg').waitFor(timeout);
    await rest(page);
  }),
  'editor-place-edit': gameEditor(place, async (page) => {
    await placeBrute(page, 70, 186);
    await page.getByRole('button', { name: 'Edit', exact: true }).last().click(timeout);
    await page.getByRole('application', { name: 'Edit on the canvas' }).click({ position: { x: 257, y: 230 } });
    await page.locator('.ev .axes').waitFor(timeout);
    await rest(page);
  }),
  'editor-place-play': gameEditor(place, async (page) => {
    await placeBrute(page, 257, 261);
    await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Play' }).click(timeout);
    await page.locator('.ogm-board.ev[data-playing]').waitFor(timeout);
    await rest(page);
  }),
};
