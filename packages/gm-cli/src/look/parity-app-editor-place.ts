import type { AppFixture } from './parity-app-logo.js';
import { cellar, filled, placeBrute } from './parity-app-editor-arena.js';
import { gameEditor, rest, timeout, type BoardGame } from './parity-app-editor-game.js';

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

/** The gear of the map, and a monster from its card into the game. */
export const PLACE_FIXTURES: Record<string, AppFixture> = {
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
