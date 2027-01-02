import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { planControls } from '../src/controls-layouts.js';

type Controls = Parameters<typeof planControls>[0];
const button = (action: string, place: object = {}, icon = action) => ({
  action,
  icon,
  label: action,
  behavior: 'tap',
  ...place,
});
const diamond = (layout: string, buttons: object[]) => ({
  layout,
  ...(layout === 'tap' ? {} : { stick: 'move' }),
  buttonLayout: 'diamond',
  buttons,
});
const cluster = (layout: string, buttons: object[]) => ({ ...diamond(layout, buttons), buttonLayout: undefined });
const plan = (controls: object) => planControls(controls as Controls);
const confirm = button('confirm', { slot: 'bottom' });
const back = button('back', { slot: 'right' });
const home = diamond('stick', [confirm, back, button('attack', { slot: 'left' }), button('map', { slot: 'top' })]);
const menu = diamond('dpad', [confirm, back]);

it('is silent for a home layout and one menu layout, however many screens use them', () => {
  const { sets, warnings } = plan({ gameplay: home, menu, info: menu, talk: diamond('stick', [confirm]) });
  expect(warnings).toEqual([]);
  /* Buttons that only disappear leave the picture as it was, so that is no new layout to learn. */
  expect(sets.map((set) => [set.set, set.layout])).toEqual([
    ['gameplay', 'gameplay'],
    ['menu', 'menu'],
    ['info', 'menu'],
    ['talk', 'gameplay'],
  ]);
  expect(sets[3]!.differs).toEqual([]);
});

it('counts the diamond as one layout whichever slots a screen fills', () => {
  const shop = diamond('dpad', [confirm, button('sell', { slot: 'left' })]);
  const { sets, warnings } = plan({ gameplay: home, menu, shop });
  expect(warnings).toEqual([]);
  expect(sets[2]!.layout).toBe('menu');
});

it('names every set of a third layout and the merge that leaves two', () => {
  const { warnings } = plan({
    gameplay: home,
    title: diamond('tap', [confirm]),
    menu,
    results: diamond('tap', [confirm, back]),
  });
  expect(warnings).toEqual([
    '3 different controller layouts, and a game needs at most two: gameplay; title (also results); menu. Smallest merge: keep gameplay and menu, and move title, results to one of them',
  ]);
});

it('does not count the same controls arranged for a smaller screen', () => {
  const small = diamond('stick', [
    confirm,
    back,
    button('attack', { slot: 'top' }),
    button('map', { position: 'mid-right' }),
  ]);
  const { sets, warnings } = plan({ gameplay: home, 'gameplay-small': small, menu });
  expect(warnings).toEqual([]);
  expect(sets[1]!.layout).toBe('gameplay');
  /* Only a size says so: a settings menu that swaps confirm and back is the drift this check is for. */
  const swapped = diamond('dpad', [button('confirm', { slot: 'right' }), button('back', { slot: 'bottom' })]);
  expect(plan({ gameplay: home, menu, 'menu-settings': swapped }).warnings.join()).toMatch(
    /confirm changes place.*back changes place/u,
  );
  /* A set with other actions is another screen, whatever its name says. */
  const other = cluster('stick', [button('use')]);
  expect(plan({ gameplay: home, 'gameplay-wide': other, menu }).warnings.join()).toMatch(/3 different/u);
});

it('warns when confirm, back or the main action changes place, by icon as well as by action', () => {
  const swapped = diamond('dpad', [
    button('jump', { slot: 'right' }, 'confirm'),
    button('attack', { slot: 'bottom' }, 'back'),
  ]);
  const { warnings } = plan({ gameplay: home, menu: swapped });
  expect(warnings).toEqual([
    'confirm changes place: bottom in gameplay; right in menu',
    'back changes place: right in gameplay; bottom in menu',
  ]);
  const named = (slot: string) => diamond('stick', [button('attack'), button('confirm', { slot }, 'use')]);
  expect(plan({ gameplay: named('left'), menu: named('right') }).warnings.join()).toMatch(/confirm changes place/u);
  const main = diamond('stick', [button('attack', { slot: 'left', primary: true })]);
  expect(plan({ gameplay: main, menu: diamond('dpad', [button('attack', { slot: 'top' })]) }).warnings).toEqual([
    'main action attack changes place: left in gameplay; top in menu',
  ]);
});

it('reads a diamond the way the host fills it: declared slots first, then top, left, right, bottom', () => {
  const { sets } = plan({ gameplay: diamond('stick', [button('map'), back, button('use'), button('jump')]) });
  expect(sets[0]!.buttons.map(({ action, place }) => `${action} ${place}`)).toEqual([
    'map top',
    'back right',
    'use left',
    'jump bottom',
  ]);
});

it('asks for the diamond and says which slots fit', () => {
  const five = cluster(
    'stick',
    ['attack', 'use', 'roll', 'heart', 'map'].map((action) => button(action)),
  );
  expect(plan({ gameplay: five }).warnings).toEqual([
    'gameplay: buttons are not in the standard diamond; with buttonLayout "diamond" these fit: attack bottom, use right, roll left, heart top; map is a fifth: drop it, merge it by context, move it to a menu, or make it the one extra button (position)',
  ]);
  const pages = cluster('dpad', [button('back'), button('confirm')]);
  expect(plan({ gameplay: home, menu: pages }).warnings.join()).toContain('these fit: confirm bottom, back right');
  /* One button is no arrangement. */
  expect(plan({ gameplay: cluster('stick', [button('attack')]) }).warnings).toEqual([]);
});

it('sends directions drawn as buttons to a D-pad, and allows one extra button beside the diamond', () => {
  const sided = cluster('tap', [
    button('left', { side: 'left' }),
    button('right', { side: 'left' }),
    button('jump', { side: 'right' }),
  ]);
  expect(plan({ gameplay: sided }).warnings.join()).toMatch(/these fit: jump bottom; put left, right on a D-pad/u);
  const duck = cluster('tap', [button('duck', { side: 'left' }), button('jump', { side: 'right' })]);
  expect(plan({ gameplay: duck }).warnings.join()).not.toMatch(/D-pad/u);
  const extra = (...positions: string[]) =>
    diamond('stick', [confirm, ...positions.map((position, index) => button(`extra${index}`, { position }, 'use'))]);
  expect(plan({ gameplay: extra('mid-right') }).warnings).toEqual([]);
  expect(plan({ gameplay: extra('mid-right', 'mid-left') }).warnings).toEqual([
    'gameplay: 2 buttons outside the diamond (extra0, extra1); at most one extra',
  ]);
});

it('leaves pointer sets and sets that draw nothing out', () => {
  const pointer = { layout: 'tap', kind: 'pointer', buttons: [] };
  const { sets } = plan({ gameplay: home, menu, map: pointer, cutscene: { layout: 'tap', buttons: [] } });
  expect(sets.map((set) => set.set)).toEqual(['gameplay', 'menu']);
});

/* A menu played with the mouse keeps its controller buttons and shows none, so there is no layout to learn. */
it('does not count or correct a set that only maps controller buttons', () => {
  const clicked = { layout: 'tap', buttons: [], padButtons: ['confirm', 'back', 'map'] };
  const { sets, warnings } = plan({ gameplay: home, menu, clicked, 'clicked-map': clicked });
  expect(warnings).toEqual([]);
  expect(sets.map((set) => set.set)).toEqual(['gameplay', 'menu']);
});

it('says for each set what differs from the home layout', () => {
  const { sets } = plan({
    gameplay: home,
    menu: diamond('dpad', [confirm, button('attack', { slot: 'top' }), button('use', { position: 'mid-left' })]),
  });
  expect(sets[1]!.differs).toEqual(['left side dpad', 'attack left -> top', 'use at mid-left']);
});

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

/* A published game must keep building: a drifting layout is told, never a failed gate. */
it('warns without failing, and prints the table on request', async () => {
  const { gm } = await import('./helpers.js');
  const root = mkdtempSync(join(tmpdir(), 'gm-layouts-'));
  roots.push(root);
  const actions = { move: 'stick', confirm: 'button', back: 'button', attack: 'button', map: 'button' };
  /* Play leaves the top empty, so the menu may put confirm there. */
  const play = diamond('stick', [confirm, back, button('attack', { slot: 'left' })]);
  const controls = { gameplay: play, menu: diamond('dpad', [button('confirm', { slot: 'top' }), back]) };
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ inputs: { actions, controls } }));
  const plain = await gm(['check', 'controls'], { cwd: root });
  expect(plain.code).toBe(0);
  expect(plain.err).toEqual(['warning: confirm changes place: bottom in gameplay; top in menu']);
  expect(plain.out).toEqual([]);
  const explained = await gm(['check', 'controls', '--explain'], { cwd: root });
  expect(explained.out.join('\n')).toMatch(
    /menu +menu +dpad +confirm top, back right +left side dpad; confirm bottom -> top/u,
  );
  const json = await gm(['check', 'controls', '--json'], { cwd: root });
  expect(JSON.parse(json.out[0]!)).toMatchObject({ ok: true, errors: [], warnings: [expect.any(String)] });
  /* The whole-game gate reports the same warning. */
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const whole = await gm(['check', '--json'], { cwd: root });
  expect(JSON.parse(whole.out.at(-1)!)).toMatchObject({ controlErrors: [], controlWarnings: [expect.any(String)] });
}, 90_000);

it('fails a set that puts another action in a place another set uses (#4927)', async () => {
  const { gm } = await import('./helpers.js');
  const root = mkdtempSync(join(tmpdir(), 'gm-layouts-'));
  roots.push(root);
  const actions = { move: 'stick', confirm: 'button', back: 'button', attack: 'button', map: 'button' };
  const controls = { gameplay: home, menu: diamond('dpad', [button('confirm', { slot: 'left' }), back]) };
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ inputs: { actions, controls } }));
  const result = await gm(['check', 'controls', '--json'], { cwd: root });
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out[0]!)).toMatchObject({
    ok: false,
    errors: [
      "left holds attack in gameplay and confirm in menu: keep each button's place in every set, or leave it empty",
    ],
  });
  /* The same buttons in their own places pass. */
  const fixed = { gameplay: home, menu: diamond('dpad', [confirm, back]) };
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ inputs: { actions, controls: fixed } }));
  expect((await gm(['check', 'controls'], { cwd: root })).code).toBe(0);
}, 90_000);

it('keeps a named exception in the report as known, without failing the check (#4927)', async () => {
  const { gm } = await import('./helpers.js');
  const root = mkdtempSync(join(tmpdir(), 'gm-layouts-'));
  roots.push(root);
  const actions = { move: 'stick', confirm: 'button', back: 'button', attack: 'button', map: 'button' };
  const controls = { gameplay: home, menu: diamond('dpad', [button('confirm', { slot: 'left' }), back]) };
  mkdirSync(join(root, '.git'));
  for (const game of ['held', 'other']) {
    mkdirSync(join(root, 'games', game), { recursive: true });
    writeFileSync(join(root, 'games', game, 'gm.manifest.json'), JSON.stringify({ inputs: { actions, controls } }));
  }
  const exception = { game: 'held', check: 'controls.shared-places', reason: 'game on hold, ticket 7' };
  writeFileSync(join(root, 'gm-check-exceptions.json'), JSON.stringify({ exceptions: [exception] }));
  const held = await gm(['check', 'controls'], { cwd: join(root, 'games', 'held') });
  expect(held.code).toBe(0);
  expect(held.err).toContain(
    "known (game on hold, ticket 7): left holds attack in gameplay and confirm in menu: keep each button's place in every set, or leave it empty",
  );
  /* The exception names one game; the other still fails. */
  expect((await gm(['check', 'controls'], { cwd: join(root, 'games', 'other') })).code).toBe(1);
  writeFileSync(join(root, 'gm-check-exceptions.json'), JSON.stringify({ exceptions: [{ ...exception, reason: '' }] }));
  const bare = await gm(['check', 'controls', '--json'], { cwd: join(root, 'games', 'held') });
  /* An exception without a reason is an error of its own, and covers nothing. */
  expect(JSON.parse(bare.out[0]!).errors).toEqual([
    expect.stringContaining('needs a reason'),
    expect.stringContaining('left holds attack'),
  ]);
}, 90_000);

it('gives slotted buttons of a sided tap set their diamond place, apart from the edge rows (#4927)', () => {
  const row = (action: string, side: string) => button(action, { side });
  const play = {
    layout: 'tap',
    buttons: [row('left', 'left'), row('right', 'left'), row('attack', 'right'), row('map', 'right')],
  };
  const menu = {
    layout: 'tap',
    buttonLayout: 'diamond',
    buttons: [
      row('left', 'left'),
      row('right', 'left'),
      button('back', { slot: 'top' }),
      button('confirm', { slot: 'right' }),
    ],
  };
  const { sets, shared } = plan({ gameplay: play, menu });
  expect(sets.find(({ set }) => set === 'menu')!.buttons).toEqual([
    { action: 'left', place: 'left edge 1' },
    { action: 'right', place: 'left edge 2' },
    { action: 'back', place: 'top' },
    { action: 'confirm', place: 'right' },
  ]);
  expect(shared).toEqual([]);
});

it('compares the places of a sideways set with the other sets of a sideways screen alone', () => {
  const [attack, use] = [button('attack', { slot: 'left' }), button('use', { slot: 'left' })];
  const gameplay = { ...diamond('stick', [attack]), landscape: 'flat' };
  const flat = diamond('dpad', [use]);
  const alone = plan({ gameplay, flat, menu });
  expect(alone.shared).toEqual([]);
  /* It is no further layout to learn either. */
  expect(alone.warnings).toEqual([]);
  expect(plan({ gameplay, flat, menu: diamond('dpad', [button('sell', { slot: 'left' })]) }).shared).toEqual([
    expect.stringContaining('left holds attack in gameplay and sell in menu'),
    expect.stringContaining('left holds use in flat and sell in menu'),
  ]);
});
