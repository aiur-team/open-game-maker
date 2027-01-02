import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { readChatAssets, removeChatAssets, stageChatAssets } from '../../build-chat/asset-draft';
import { useEditorShell } from './context';
import { PanelTools } from './panel-parts';
import { renderEditor, testCategories } from './shell.testing';
import type { EditorSize } from './size';
import { collectSlots, type EditorSlots } from './slots';

const energy = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('../../energy/api', () => ({ useEnergy: () => energy }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  energy.data = undefined;
  vi.unstubAllGlobals();
});

const navs = () =>
  [...document.querySelectorAll('[data-editor-nav]')].map((nav) => nav.getAttribute('data-editor-nav'));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
/* A breadcrumb has the same name as its category tile, chip or gear. */
const tiles = () => within(screen.getByRole('navigation', { name: 'Categories' }));
const chips = () => within(screen.getByRole('group', { name: 'Subcategories' }));
const crumbs = () => within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));

it.each<[EditorSize, boolean]>([
  ['portrait', false],
  ['landscape', false],
  ['desktop', true],
])('makes room in %s for what waits in the message bar, unless the creator opens the tools', (size, open) => {
  const brute = [{ id: 'arena/monsters/brute', name: 'Goblin Brute' }];
  const tools = () => screen.queryByRole('navigation', { name: 'Tools' }) !== null;
  renderEditor({ size, chatKey: 'chat' });
  expect(tools()).toBe(true);
  act(() => stageChatAssets('chat', brute));
  expect(tools()).toBe(open);
  if (!open) press('Select tool, show the tools');
  expect(tools()).toBe(true);
  act(() => removeChatAssets('chat', readChatAssets('chat')));
  expect(tools()).toBe(true);
});

it.each<EditorSize>(['portrait', 'landscape', 'desktop'])(
  'has a way back to the closed panel of an only category in %s',
  (size) => {
    renderEditor({ size, categories: [testCategories[1]!] });
    const panel = navs();
    screen.getByRole('button', { name: 'Collapse the panel' }).focus();
    press('Collapse the panel');
    expect(navs()).toEqual(['top']);
    expect(tiles().getByRole('button', { name: 'Sound' })).toHaveFocus();
    press('Sound');
    expect(navs()).toEqual(panel);
  },
);

it('opens a folded category nav from its one tile', () => {
  renderEditor({ size: 'landscape' });
  press('Collapse the categories');
  fireEvent.click(tiles().getByRole('button', { name: 'Arena' }));
  expect(tiles().getByRole('button', { name: 'Sound' })).toBeVisible();
});

describe('the navs', () => {
  it.each<[EditorSize, string[]]>([
    ['portrait', ['top', 'left', 'bottom']],
    ['landscape', ['top', 'left', 'right']],
    ['desktop', ['top', 'left', 'right']],
  ])('has three in %s, with the drawer or the right panel but never both', (size, expected) => {
    renderEditor({ size });
    expect(navs()).toEqual(expected);
  });

  it.each<EditorSize>(['portrait', 'landscape', 'desktop'])(
    'never has more than three in %s, whatever is open or folded',
    (size) => {
      renderEditor({ size });
      const check = () => {
        expect(navs().length).toBeLessThanOrEqual(3);
        expect(new Set(navs()).size).toBe(navs().length);
        expect(navs()).not.toEqual(expect.arrayContaining(['bottom', 'right']));
      };
      for (const name of ['Settings', 'Environment', 'Set dressing']) {
        fireEvent.click(chips().getByRole('button', { name }));
        check();
      }
      for (const name of ['Collapse the panel', 'Collapse the categories']) {
        press(name);
        check();
      }
    },
  );

  it('folds each nav and keeps it folded after a reload, per game and screen size', () => {
    const { unmount } = renderEditor({ size: 'landscape' });
    press('Collapse the categories');
    press('Collapse the tools');
    press('Collapse the panel');
    unmount();

    const again = renderEditor({ size: 'landscape' });
    expect(screen.queryByRole('button', { name: 'Sound' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Select tool, show the tools' })).toBeVisible();
    /* A closed panel leaves no bar behind. */
    expect(navs()).toEqual(['top', 'left']);
    again.unmount();

    const other = renderEditor({ size: 'landscape', gameId: 'another' });
    expect(screen.getByRole('button', { name: 'Collapse the panel' })).toBeVisible();
    other.unmount();
    renderEditor({ size: 'desktop' });
    expect(screen.getByRole('button', { name: 'Collapse the tools' })).toBeVisible();
  });

  it('closes the drawer on a swipe down, but not from its content, and opens it from its category', async () => {
    renderEditor({ slots: { assets: () => <p>Cards</p> } });
    const drawer = () => screen.getByRole('region', { name: 'Catalogue' });
    /* A panel of 300px, 200px of them its list. */
    const sizes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return new DOMRect(0, 0, 390, this.matches('.scr') ? 200 : 300);
    });
    const swipe = (from: Element, ...[x, y]: number[]) => {
      fireEvent.pointerDown(from, { clientX: 100, clientY: 600 });
      fireEvent.pointerUp(from, { clientX: 100 + x!, clientY: 600 + y! });
    };
    swipe(screen.getByText('Cards'), 0, 90);
    swipe(drawer().querySelector('.grab')!, 0, 30);
    swipe(chips().getByRole('button', { name: 'Environment' }), -120, 60);
    expect(screen.getByText('Cards')).toBeVisible();
    expect(drawer().style.getPropertyValue('--panel-height')).toBe('270px');
    swipe(drawer().querySelector('.grab')!, 0, -90);
    expect(drawer().style.getPropertyValue('--panel-height')).toBe('390px');
    swipe(drawer().querySelector('.grab')!, 0, 90);
    expect(screen.queryByText('Cards')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Catalogue' })).toBeNull();
    sizes.mockRestore();
    /* The click that ends a drag is over by then. */
    await new Promise((done) => setTimeout(done));
    fireEvent.click(tiles().getByRole('button', { name: 'Arena' }));
    expect(screen.getByText('Cards')).toBeVisible();
    expect(drawer()).not.toHaveAttribute('data-height');
  });

  it('leaves only the bar while the game runs from the editor', () => {
    renderEditor({ bar: { playing: true } });
    expect(navs()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('has no category nav for one category, no tools without a canvas, and only the bar for none', () => {
    const one = renderEditor({ categories: [testCategories[1]!] });
    expect(navs()).toEqual(['bottom']);
    one.unmount();
    renderEditor({ categories: [] });
    expect(navs()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
  });
});

describe('where the creator is', () => {
  it('steps into a group and back up its breadcrumbs', () => {
    renderEditor();
    press('Environment');
    expect(chips().getByRole('button', { name: 'Walls' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chips().getByRole('button', { name: 'Set dressing' }));
    const trail = crumbs().getAllByRole('button');
    expect(trail.map(({ textContent }) => textContent)).toEqual(['Arena', 'Environment', 'Set dressing']);
    fireEvent.click(trail[0]!);
    expect(chips().getByRole('button', { name: 'Monsters' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('closes the arena when the creator leaves its category', () => {
    const close = vi.fn();
    renderEditor({ arena: { active: true, close } as never });
    press('Sound');
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes the arena when a chip that tests in it gives way to one that does not', () => {
    const [arena, sound] = testCategories as [(typeof testCategories)[0], (typeof testCategories)[0]];
    const close = vi.fn();
    const hero = { ...sound, id: 'hero', subcategories: [arena.subcategories[2]!, sound.subcategories[1]!] };
    renderEditor({ categories: [hero], arena: { active: true, close } as never });
    press('Mix');
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes the arena and the gear with their category when the game hides it', () => {
    const close = vi.fn();
    const { update } = renderEditor({ arena: { active: true, close } as never });
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    update({ panelState: { arena: { visible: false } } });
    expect(close).toHaveBeenCalledOnce();
    expect(chips().getByRole('button', { name: 'Music' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the category settings from the gear', () => {
    renderEditor();
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('slider', { name: 'Enemy speed' })).toBeVisible();
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    expect(screen.queryByRole('slider', { name: 'Enemy speed' })).toBeNull();
  });
});

it('shows the controls but changes none while the shipped defaults are missing', () => {
  renderEditor({ defaults: undefined, baselineError: 'Could not load editor defaults.' });
  fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('slider', { name: 'Enemy speed' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load editor defaults.');
});

describe('snap and grid', () => {
  it('end the gear’s list where things are placed, and are kept for the game', () => {
    const settings = () => fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    const snap = () => screen.getByRole('switch', { name: 'Snap' });
    const grid = () => screen.getByRole('spinbutton', { name: 'Grid size' });
    const { unmount } = renderEditor();
    settings();
    expect(snap()).toBeChecked();
    expect(grid()).toHaveValue(1);
    fireEvent.click(snap());
    fireEvent.change(grid(), { target: { value: '0.5' } });
    unmount();
    renderEditor();
    settings();
    expect(snap()).not.toBeChecked();
    expect(grid()).toHaveValue(0.5);
  });

  it('let a size be typed digit by digit, and take only one a grid can have', () => {
    const { unmount } = renderEditor();
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    const size = screen.getByRole('spinbutton', { name: 'Grid size' });
    for (const value of [0, 2000]) {
      fireEvent.change(size, { target: { value: String(value) } });
      expect(size).toHaveValue(value);
    }
    fireEvent.blur(size);
    expect(size).toHaveValue(1);
    unmount();
    renderEditor();
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('spinbutton', { name: 'Grid size' })).toHaveValue(1);
  });

  it('give a category with a canvas its gear, and a category without one nothing', () => {
    const [arena, sound] = testCategories as [(typeof testCategories)[0], (typeof testCategories)[0]];
    renderEditor({ categories: [{ ...arena, settings: undefined }, sound] });
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('switch', { name: 'Snap' })).toBeVisible();
    fireEvent.click(tiles().getByRole('button', { name: 'Sound' }));
    expect(chips().queryByRole('button', { name: 'Settings' })).toBeNull();
  });

  it.each([
    ['gives its first category a gear for the default controls', { jump: 'button' }, 'Arena', 1],
    ['keeps the other categories without one', { jump: 'button' }, 'Sound', 0],
    ['has no gear without on-screen buttons', {}, 'Arena', 0],
    ['keeps what its maker saved within reach', {}, 'Arena', 1, { 'host.controller': {} }],
  ])('a game that has none %s (#3402)', (_, actions, category, gears, globals: Record<string, unknown> = {}) => {
    renderEditor({
      categories: testCategories.map((of) => ({ ...of, settings: undefined, canvas: undefined })),
      manifest: { inputs: { actions } as unknown as GameManifest['inputs'] } as GameManifest,
      session: { doc: { schemaVersion: 1, globals, entities: {} } },
    });
    fireEvent.click(tiles().getByRole('button', { name: category }));
    expect(chips().queryAllByRole('button', { name: 'Settings' })).toHaveLength(gears);
  });
});

describe('a link to a map scene', () => {
  const map = { ...testCategories[1]!, id: 'map', label: 'Map', canvas: 'scene' as const };
  const caves = { ...map, id: 'caves', label: 'Caves' };
  const categories = [...testCategories, map, caves];
  const open = () => tiles().getByRole('button', { pressed: true }).getAttribute('aria-label');

  it('opens the category that shows scenes', () => {
    renderEditor({ categories, editorSearch: 'mode=edit&scene=crypt' });
    expect(open()).toBe('Map');
  });

  /* A category may show the running level and list its scenes in a chip; `level` joins the contract with #3677. */
  const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes' as const };
  const level = { ...map, canvas: 'level', subcategories: [...map.subcategories, scenes] } as unknown as typeof map;
  it.each([
    ['shows scenes on its canvas', map],
    ['lists scenes in a chip', level],
  ])('opens a category that %s, with the scene’s settings behind the gear', (_, category) => {
    const slots = { sceneSettings: ({ scene }: { scene: string }) => <p>Settings of {scene}</p> };
    renderEditor({ categories: [...testCategories, category], editorSearch: 'mode=edit&scene=crypt', slots });
    expect(open()).toBe('Map');
    fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
    expect(screen.getByText('Settings of crypt')).toBeVisible();
  });

  it('opens it too while the editor is already open, and then leaves the choice to the creator', () => {
    const { update } = renderEditor({ categories, editorSearch: 'mode=edit' });
    expect(open()).toBe('Arena');
    update({ editorSearch: 'mode=edit&scene=crypt' });
    expect(open()).toBe('Map');
    fireEvent.click(tiles().getByRole('button', { name: 'Arena' }));
    update({ editorSearch: 'mode=edit&scene=crypt' });
    expect(open()).toBe('Arena');
    /* Another scene picked in a second category of scenes stays there. */
    fireEvent.click(tiles().getByRole('button', { name: 'Caves' }));
    update({ editorSearch: 'mode=edit&scene=hall' });
    expect(open()).toBe('Caves');
  });
});

it('gives a canvas that shows the running level the tools and the grid, and no arena', () => {
  const [arena, sound] = testCategories as [(typeof testCategories)[0], (typeof testCategories)[0]];
  const close = vi.fn();
  /* `level` joins the contract with #3015. */
  const level = { ...arena, id: 'level', label: 'Level', canvas: 'level' } as unknown as typeof arena;
  renderEditor({ categories: [level, sound], arena: { close, active: false } as never });
  expect(navs()).toEqual(['top', 'left', 'bottom']);
  fireEvent.click(chips().getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('switch', { name: 'Snap' })).toBeVisible();
  fireEvent.click(tiles().getByRole('button', { name: 'Sound' }));
  expect(close).not.toHaveBeenCalled();
});

it('opens Resources for the edited game, keeping the version it is on', () => {
  renderEditor();
  expect(screen.getByRole('link', { name: /^Minerals unknown/ })).toHaveAttribute(
    'href',
    '/g/game/resources?mode=edit&v=b_side',
  );
});

it.each([
  [60, null],
  [92, 'ogm-low'],
  [100, 'ogm-out'],
])('warns on the meter when little is left: %i%% of Minerals used', (usedPercent, warning) => {
  energy.data = { sources: [{ id: 'claude:max', usedPercent, stale: false, basis: 'measured' }] };
  renderEditor();
  const meter = screen.getByRole('link', { name: `Minerals ${100 - usedPercent} percent, Gas unknown` });
  expect(['ogm-low', 'ogm-out'].filter((name) => meter.classList.contains(name))).toEqual(warning ? [warning] : []);
});

it('frames a game with a fixed, wide shape between the navs until it is played', () => {
  const stage = document.createElement('div');
  const ratio = () => stage.style.getPropertyValue('--stage-ratio');
  const presentation = (fit: string, w: number, h: number) =>
    ({ manifest: { presentation: { orientation: 'any', minLogical: { w, h }, fit } }, compareRoot: stage }) as never;
  const wide = renderEditor(presentation('fixed', 240, 160));
  expect(ratio()).toBe('240 / 160');
  expect(document.querySelector('.ev')).toHaveAttribute('data-framed', 'beside-tools');
  wide.update({ bar: { ...wide.shell.bar, playing: true } });
  expect(ratio()).toBe('');
  expect(document.querySelector('.ev')).not.toHaveAttribute('data-framed');
  wide.unmount();
  const withoutTools = renderEditor({
    ...(presentation('fixed', 240, 160) as object),
    categories: testCategories.map((category) => ({ ...category, canvas: undefined })),
  });
  expect(document.querySelector('.ev')).toHaveAttribute('data-framed', 'wide');
  withoutTools.unmount();
  /* Nothing stands beside a game that declares no category. */
  const alone = renderEditor({ ...(presentation('fixed', 240, 160) as object), categories: [] });
  expect(document.querySelector('.ev')).not.toHaveAttribute('data-framed');
  alone.unmount();
  for (const shape of [presentation('fixed', 160, 240), presentation('responsive', 240, 160)]) {
    const { unmount } = renderEditor(shape);
    expect(ratio()).toBe('');
    unmount();
  }
});

describe('slots', () => {
  it('fills a place from a module named after it', () => {
    const TestPanel: EditorSlots['test'] = ({ category, subcategory }) => (
      <p>
        {category.label}: {subcategory.items[0]!.label}
        <PanelTools>
          <button aria-label="Search assets" />
        </PanelTools>
      </p>
    );
    const slots = collectSlots({
      '../slots/test.tsx': { default: TestPanel as never },
      '../slots/canvas.drag.tsx': { default: () => <p>Drag layer</p> },
    });
    const stage = document.body.appendChild(document.createElement('div'));
    renderEditor({ slots, compareRoot: stage });
    press('Enemies');
    expect(screen.getByText('Arena: Chief')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Search assets' }).closest('.ab-tools')).not.toBeNull();
    expect(within(stage).getByText('Drag layer')).toBeVisible();
    stage.remove();
  });

  it('gives music and effects slots to the sound module and other lists to the controls module', () => {
    renderEditor({ slots: { sound: () => <p>Sound list</p>, controls: () => <p>Control list</p> } });
    press('Sound');
    expect(screen.getByText('Sound list')).toBeVisible();
    press('Mix');
    expect(screen.getByText('Control list')).toBeVisible();
  });

  it('shows a picked thing in the panel’s place on a phone and under the cards on desktop', async () => {
    const Pick = () => {
      const { openProperties } = useEditorShell();
      return <button onClick={() => openProperties({ id: 'g1', label: 'Goblin' })}>Pick the goblin</button>;
    };
    const slots: Partial<EditorSlots> = { assets: Pick, properties: ({ thing }) => <p>About {thing.label}</p> };
    const phone = renderEditor({ slots });
    press('Pick the goblin');
    expect(screen.getByText('About Goblin')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pick the goblin' })).toBeNull();
    phone.unmount();

    renderEditor({ slots, size: 'desktop' });
    press('Pick the goblin');
    expect(screen.getByText('About Goblin')).toBeVisible();
    /* The settings scroll and Close stays put; editor-shell.spec.ts measures what is in view. */
    expect(screen.getByText('About Goblin').closest('.scr')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Close properties' }).closest('.scr')).toBeNull();
    press('Close properties');
    await waitFor(() => expect(screen.queryByText('About Goblin')).toBeNull());
    expect(screen.getByRole('button', { name: 'Pick the goblin' })).toBeVisible();
  });
});
