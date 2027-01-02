import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { checkControls } from '../src/controls-check.js';
import { reportControls } from '../src/controls-layouts.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function game(inputs: unknown, source = ''): string {
  const root = mkdtempSync(join(tmpdir(), 'gm-controls-'));
  roots.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ inputs }));
  writeFileSync(join(root, 'src', 'game.ts'), source);
  return root;
}
const inputs = {
  actions: { move: 'stick', attack: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [{ action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' }],
    },
  },
};

it('requires host control sets and rejects invalid action references', () => {
  expect(checkControls(game(inputs, '// The host draws touch controls for this game.'))).toEqual([]);
  expect(checkControls(game({ actions: inputs.actions, touch: 'self' })).join(' ')).toMatch(/self|controls/u);
  const bad = { ...inputs, controls: { gameplay: { ...inputs.controls.gameplay, stick: 'attack' } } };
  expect(checkControls(game(bad)).join(' ')).toMatch(/attack/u);
});

it('accepts edge sides only on tap sets, where no stick shares the corner', () => {
  const button = { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap', side: 'left' };
  const tap = { ...inputs, controls: { gameplay: { layout: 'tap', buttons: [button] } } };
  expect(checkControls(game(tap))).toEqual([]);
  const stick = { ...inputs, controls: { gameplay: { ...inputs.controls.gameplay, buttons: [button] } } };
  expect(checkControls(game(stick))).toEqual(['inputs.controls.gameplay: button sides require tap layout']);
});

/* #1590: a game opts into the floating aim stick in its manifest; a mistyped opt-in must fail the gate, not draw nothing. */
it('accepts a floating aim stick with a tap action and rejects one the host cannot draw', () => {
  const aim = {
    actions: { move: 'stick', aim: 'stick', attack: 'button' },
    controls: {
      gameplay: {
        layout: 'two-stick',
        stick: 'move',
        secondStick: 'aim',
        secondStickMode: 'floating',
        secondStickTap: 'attack',
        buttons: [],
      },
    },
  };
  expect(checkControls(game(aim))).toEqual([]);
  const set = aim.controls.gameplay;
  const withSet = (patch: object) => game({ ...aim, controls: { gameplay: { ...set, ...patch } } });
  expect(checkControls(withSet({ secondStickTap: 'aim' })).join(' ')).toMatch(/secondStickTap must name a button/u);
  expect(checkControls(withSet({ secondStickMode: 'fixed' })).join(' ')).toMatch(/needs secondStickMode floating/u);
  expect(
    checkControls(
      game({ ...inputs, controls: { gameplay: { ...inputs.controls.gameplay, secondStickTap: 'attack' } } }),
    ).join(' '),
  ).toMatch(/require two-stick/u);
});

it('checks that the actions only a controller has are button actions named once', () => {
  const withPad = (padButtons: string[]) =>
    game({
      actions: { ...inputs.actions, yes: 'button' },
      controls: { gameplay: { ...inputs.controls.gameplay, padButtons } },
    });
  expect(checkControls(withPad(['yes']))).toEqual([]);
  expect(checkControls(withPad(['move'])).join(' ')).toMatch(/move must name a button action/u);
  expect(checkControls(withPad(['yes', 'yes'])).join(' ')).toMatch(/duplicate button yes/u);
});

it('checks a bottom-center button and the stick its drag steers', () => {
  const block = { action: 'attack', icon: 'block', label: 'Block', behavior: 'hold', position: 'bottom-center' };
  const withButtons = (buttons: object[]) =>
    game({ ...inputs, controls: { gameplay: { ...inputs.controls.gameplay, buttons } } });
  expect(checkControls(withButtons([{ ...block, dragStick: 'move' }]))).toEqual([]);
  expect(checkControls(withButtons([{ ...block, dragStick: 'attack' }])).join(' ')).toMatch(
    /dragStick must name a stick/u,
  );
  expect(checkControls(withButtons([block, { ...block, action: 'use', icon: 'use', label: 'Use' }])).join(' ')).toMatch(
    /only one button can sit at bottom-center/u,
  );
});

it('allows one heart and one flame at the mid edges, never two at one edge (#2395)', () => {
  const button = (action: string, icon: string, position: string) => ({
    action,
    icon,
    label: action,
    behavior: 'tap',
    position,
  });
  const withButtons = (buttons: object[]) =>
    game({
      ...inputs,
      actions: { ...inputs.actions, use: 'button' },
      controls: { gameplay: { ...inputs.controls.gameplay, buttons } },
    });
  expect(
    checkControls(withButtons([button('attack', 'heart', 'mid-left'), button('use', 'flame', 'mid-right')])),
  ).toEqual([]);
  expect(
    checkControls(withButtons([button('attack', 'heart', 'mid-left'), button('use', 'flame', 'mid-left')])).join(' '),
  ).toMatch(/only one button can sit at mid-left/u);
  const tap = (buttons: object[]) =>
    game({ actions: { attack: 'button', use: 'button' }, controls: { gameplay: { layout: 'tap', buttons } } });
  expect(
    checkControls(tap([button('attack', 'attack', 'mid-left'), { ...button('use', 'flame', 'mid-right') }])),
  ).toEqual([]);
  expect(
    checkControls(
      tap([
        { ...button('attack', 'attack', 'mid-left') },
        { action: 'use', icon: 'use', label: 'Use', behavior: 'tap', side: 'right' },
      ]),
    ).join(' '),
  ).toMatch(/sided buttons cannot also place buttons by position/u);
});

it('flags recognizable game-owned on-screen controller markup', () => {
  expect(
    checkControls(game(inputs, '<div class="virtual-joystick"><button class="touch-button">A</button></div>')).join(
      ' ',
    ),
  ).toMatch(/controller/u);
  const root = game(inputs);
  writeFileSync(join(root, 'index.html'), '<div id="touch"><button data-key="ArrowUp"></button></div>');
  expect(checkControls(root).join(' ')).toMatch(/index.html/u);
});

it('flags key-letter prompts in game text and leaves ordinary words alone', () => {
  for (const text of [
    "showPrompt('TAP A!');",
    "ctx.fillText('Press E to open', x, y);",
    '`Hold X`',
    "'press [e]'",
    "'Press Space to start'",
    "'press e to talk'",
  ])
    expect(checkControls(game(inputs, text)).join(' ')).toMatch(/letter prompt/u);
  for (const text of [
    "'Hold a moment'",
    "'Hold A moment'",
    "'Tap A Card'",
    "'Tap a tile to flip it'",
    "'Press on'",
    "'Open chest'",
    'const tap = 1;',
  ])
    expect(checkControls(game(inputs, text))).toEqual([]);
});

it('points at the prompt line and skips test files in source folders', () => {
  const root = game(inputs, "const a = 1;\nctx.fillText('Press E to open', 4, 4);");
  expect(checkControls(root)).toEqual([expect.stringMatching(/^src\/game\.ts:2: letter prompt "Press E"/u)]);
  writeFileSync(join(root, 'src', 'game.ts'), '');
  writeFileSync(join(root, 'src', 'prompt.test.ts'), "expect(text).not.toBe('Press E to open');");
  expect(checkControls(root)).toEqual([]);
});

it('makes the controls check available as a failing CLI gate', async () => {
  const { gm } = await import('./helpers.js');
  const root = game({ actions: { move: 'stick' }, touch: 'self' });
  const result = await gm(['check', 'controls'], { cwd: root });
  expect(result.code).toBe(1);
  expect(result.err.join(' ')).toMatch(/self|controls/u);
}, 90_000);

it('checks a TypeScript scaffold manifest and fails closed on dynamic inputs', () => {
  const root = game(inputs);
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ id: 'scaffold' }));
  writeFileSync(
    join(root, 'src', 'manifest.ts'),
    `export const manifest = { inputs: ${JSON.stringify(inputs)} } as const;`,
  );
  expect(checkControls(root)).toEqual([]);
  writeFileSync(
    join(root, 'src', 'manifest.ts'),
    "export const manifest = { inputs: { actions: { move: 'stick' } } };",
  );
  expect(checkControls(root).join(' ')).toMatch(/gameplay/u);
  writeFileSync(join(root, 'src', 'manifest.ts'), 'export const manifest = { inputs: importedInputs };');
  expect(checkControls(root).join(' ')).toMatch(/static|resolve/u);
  writeFileSync(
    join(root, 'src', 'manifest.ts'),
    `export const manifest = { inputs: ${JSON.stringify(inputs)}, ...other };`,
  );
  expect(checkControls(root).join(' ')).toMatch(/static|resolve/u);
});

describe('a manifest that builds its inputs while it runs (#5097)', () => {
  const shared = {
    actions: { move: 'stick', attack: 'button', open: 'button' },
    controls: {
      ...inputs.controls,
      shop: {
        layout: 'stick',
        stick: 'move',
        buttons: [{ action: 'open', icon: 'use', label: 'Open', behavior: 'tap' }],
      },
    },
  };
  const report = (source: string, built?: unknown, declared?: unknown, stale = false) => {
    const root = game(declared);
    writeFileSync(join(root, 'src', 'manifest.ts'), source);
    mkdirSync(join(root, 'dist'));
    if (built) writeFileSync(join(root, 'dist', 'manifest.json'), JSON.stringify({ inputs: built }));
    if (stale) utimesSync(join(root, 'dist', 'manifest.json'), 1, 1);
    return reportControls({ json: true, err: () => undefined }, root);
  };
  const spread = `const base = {};\nexport const manifest = {\n  ...base,\n  inputs: ${JSON.stringify(inputs)},\n};`;

  it.each([
    ['a spread beside inputs', spread, 'src/manifest.ts:3 spreads another object'],
    [
      'a spread in inputs',
      'export const manifest = { inputs: { ...base } };',
      'src/manifest.ts:1 spreads another object',
    ],
    ['a computed key', 'export const manifest = { inputs: { [name]: 1 } };', 'src/manifest.ts:1 has a computed'],
    ['a variable', 'export const manifest = { inputs };', 'src/manifest.ts:1 takes `inputs` from a variable'],
    ['a call', 'export const manifest = { inputs: makeInputs() };', 'src/manifest.ts:1 uses makeInputs()'],
  ])('fails for %s, and says where and what to change', (_what, source, where) => {
    const { errors } = report(source);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`control sets not checked: ${where}`);
    expect(errors[0]).toContain('write them as a literal there');
  });

  it('does not take an old built copy, or one that differs from gm.manifest.json, for the source', () => {
    expect(report(spread, inputs, undefined, true).errors.join()).toContain(
      'dist/manifest.json is older than src/manifest.ts',
    );
    expect(report(spread, shared, inputs).errors.join()).toContain(
      'inputs in gm.manifest.json and in dist/manifest.json differ',
    );
  });

  it('accepts what it advises: inputs imported whole from gm.manifest.json', () => {
    const source =
      "import declared from '../gm.manifest.json';\nexport const manifest = { name: 'x', inputs: declared.inputs };";
    expect(report(source, undefined, inputs).errors).toEqual([]);
  });

  it('names a manifest that is not JSON', () => {
    const root = game(inputs);
    writeFileSync(join(root, 'gm.manifest.json'), '{ nope');
    expect(checkControls(root).join()).toContain('gm.manifest.json is not valid JSON');
  });

  it('checks the sets of the built copy, and says so', () => {
    const good = report(spread, inputs);
    expect(good.errors).toEqual([]);
    expect(good.sets.map(({ set }) => set)).toEqual(['gameplay']);
    expect(good.warnings[0]).toMatch(
      /^control sets checked in the built copy, dist\/manifest\.json: src\/manifest\.ts:3/u,
    );
    expect(report(spread, shared).errors.join()).toMatch(/holds attack in gameplay and open in shop/u);
  });
});

it('rejects conflicting JSON and runtime control declarations', () => {
  const root = game(inputs);
  writeFileSync(
    join(root, 'src', 'manifest.ts'),
    "export const manifest = { inputs: { actions: { move: 'stick' }, touch: 'self' } };",
  );
  expect(checkControls(root).join(' ')).toMatch(/inputs in src\/manifest\.ts and in gm\.manifest\.json differ/u);
});

it('includes TypeScript manifest failures in the main check command', async () => {
  const { gm } = await import('./helpers.js');
  const root = game(inputs);
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ id: 'scaffold' }));
  writeFileSync(
    join(root, 'src', 'manifest.ts'),
    "export const manifest = { inputs: { actions: { move: 'stick' } } };",
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const result = await gm(['check', '--json'], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.out.join(' ')).toMatch(/inputs\.controls must declare a gameplay set/u);
}, 90_000);

it('rejects generic directional controllers without banning ordinary menu helpers', () => {
  expect(checkControls(game(inputs, '<button class="left-button" aria-label="Move left"></button>')).join(' ')).toMatch(
    /controller/u,
  );
  expect(checkControls(game(inputs, 'drawTouchButton(canvas, "left");')).join(' ')).toMatch(/controller/u);
  expect(checkControls(game(inputs, "const miniButton = () => makeMenuButton('Settings');"))).toEqual([]);
});

it('scans root-level game source files for game-drawn controls', () => {
  const root = game(inputs);
  writeFileSync(join(root, 'main.ts'), 'drawTouchButton(canvas, "left");');
  expect(checkControls(root).join(' ')).toMatch(/main\.ts/u);
});

it.each(['game-2d', 'game-3d', 'game-multiplayer'])('checks the real %s scaffold', (name) => {
  const root = fileURLToPath(new URL(`../../../templates/${name}/`, import.meta.url));
  expect(checkControls(root)).toEqual([]);
});

it('names each control set that a game mapping the controller per set leaves out', () => {
  const menu = { layout: 'tap', buttons: [] };
  const sets = { ...inputs, controls: { ...inputs.controls, menu } };
  const mapped = { move: 'leftStick', attack: 'a' };
  expect(checkControls(game(sets))).toEqual([]);
  expect(checkControls(game({ ...sets, externalGamepadMappings: { gameplay: mapped, menu: mapped } }))).toEqual([]);
  expect(checkControls(game({ ...sets, externalGamepadMappings: { gameplay: mapped } }))).toEqual([
    'inputs.externalGamepadMappings: menu has no entry, so a controller does nothing there',
  ]);
});

it('takes another set for a sideways screen, and names one the host cannot swap in', () => {
  const { gameplay } = inputs.controls;
  const low = { layout: 'dpad', stick: 'move', buttons: [] };
  const check = (controls: object, more: object = {}) => checkControls(game({ ...inputs, controls, ...more }));
  const named = (landscape: string) => ({ ...gameplay, landscape });
  expect(check({ gameplay: named('low'), low })).toEqual([]);
  /* A controller never asks for it, so it needs no map of its own. */
  const externalGamepadMappings = { gameplay: { move: 'leftStick' } };
  expect(check({ gameplay: named('low'), low }, { externalGamepadMappings })).toEqual([]);

  const other = 'must name another declared set, never gameplay or menu';
  expect(check({ gameplay: named('lwo'), low })).toEqual([`inputs.controls.gameplay: landscape lwo ${other}`]);
  expect(check({ gameplay, low: { ...low, landscape: 'low' } })).toEqual([
    `inputs.controls.low: landscape low ${other}`,
  ]);
  expect(check({ gameplay, menu: { ...low, landscape: 'gameplay' } })).toEqual([
    `inputs.controls.menu: landscape gameplay ${other}`,
  ]);
  /* SDK menus ask for it by name. */
  expect(check({ gameplay: named('menu'), menu: low })).toEqual([`inputs.controls.gameplay: landscape menu ${other}`]);
  expect(check({ gameplay: named('low'), low: { ...low, landscape: 'flat' }, flat: low })).toEqual([
    'inputs.controls.gameplay: landscape low must not name a landscape set itself',
  ]);
  const actions = { ...inputs.actions, at: 'stick', hit: 'button', alt: 'button', drag: 'button', zoom: 'axis' };
  const pointer = { position: 'at', primary: 'hit', secondary: 'alt', drag: 'drag', zoom: 'zoom' };
  const mouse = { layout: 'tap', kind: 'pointer', pointer, buttons: [] };
  expect(check({ gameplay: named('mouse'), mouse }, { actions })).toEqual([
    'inputs.controls.gameplay: landscape mouse must not swap a set with a pointer',
  ]);
  /* A turn would press a held controller button twice, also between two sets with the same pointer. */
  expect(check({ gameplay, mouse: { ...mouse, landscape: 'flat' }, flat: mouse }, { actions })).toEqual([
    'inputs.controls.mouse: landscape flat must not swap a set with a pointer',
  ]);
});
