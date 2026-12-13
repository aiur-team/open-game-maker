import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { profileSchema } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkPortable } from './portable-check.js';

let game: string;
const canvas = { api: 'canvas2d-subset', fit: 'integer' };

function write(path: string, data: unknown): void {
  const file = join(game, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
}

function portable(overrides: Record<string, unknown> = {}) {
  return { standard: 1, targets: ['mini'], requires: ['canvas2d-subset'], render: { default: canvas }, ...overrides };
}

function manifest(overrides: Record<string, unknown> = {}) {
  write('gm.manifest.json', {
    id: 'portable-fixture',
    inputs: { actions: { move: 'stick', jump: 'button' } },
    saves: true,
    saveSchema: 1,
    portable: portable(),
    ...overrides,
  });
}

beforeEach(() => {
  game = mkdtempSync(join(tmpdir(), 'ogm-check-portable-'));
  write('src/main.ts', 'export const entry = true;');
});

afterEach(() => rmSync(game, { recursive: true, force: true }));

describe('profile selection and inputs', () => {
  it('uses declared targets by default and evaluates an explicitly requested candidate', () => {
    manifest({ portable: portable({ targets: ['mini', 'deck', 'mini'] }) });
    expect(checkPortable(game)).toMatchObject({ ok: true, profiles: ['mini', 'deck'] });
    expect(checkPortable(game, 'handheld-android')).toMatchObject({ ok: true, profiles: ['handheld-android'] });
  });

  it('checks per-profile requirements and renderer against guaranteed capabilities', () => {
    manifest({
      portable: portable({
        requires: ['dom'],
        entries: { mini: { entry: 'src/main.ts', requires: ['network'] } },
        render: { default: { api: 'webgl2', fit: 'responsive' } },
      }),
    });
    const result = checkPortable(game, 'mini');
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'capability-missing',
          profile: 'mini',
          message: expect.stringContaining('network'),
        }),
        expect.objectContaining({
          code: 'renderer-unavailable',
          profile: 'mini',
          message: expect.stringContaining('webgl2'),
        }),
      ]),
    );
    expect(result.findings.some(({ message }) => message.includes('"dom"'))).toBe(false);
  });

  it('gives seven fallback actions distinct buttons on Deck', () => {
    const actions = {
      attack: 'button',
      block: 'button',
      charge: 'button',
      use: 'button',
      roll: 'button',
      map: 'button',
      inventory: 'button',
    };
    manifest({ inputs: { actions } });
    expect(checkPortable(game, 'deck').ok).toBe(true);
    manifest({ inputs: { actions }, portable: portable({ pad: { inventory: 'r2' } }) });
    expect(checkPortable(game, 'deck').ok).toBe(true);
  });

  it('reserves declared pad positions before filling fallback actions', () => {
    manifest({
      inputs: { actions: { jump: 'button', attack: 'button' } },
      portable: portable({ pad: { attack: 'south' } }),
    });
    expect(checkPortable(game, 'mini').ok).toBe(true);
  });

  it('keeps a named set reachable when a later action takes an early default position', () => {
    const controls = {
      gameplay: {
        layout: 'tap',
        buttons: [
          { action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap' },
          { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
        ],
      },
    };
    manifest({
      inputs: { actions: { jump: 'button', confirm: 'button' }, controls },
      portable: portable({ pad: { confirm: 'south' } }),
    });
    expect(checkPortable(game, 'mini').ok).toBe(true);
    manifest({
      inputs: { actions: { jump: 'button', confirm: 'button' }, controls },
      portable: portable({ pad: { confirm: 'south', jump: 'south' } }),
    });
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({ code: 'pad-collision', message: expect.stringContaining('gameplay') }),
    );
  });

  it('reports Start, handheld axis, a second stick and optional-only triggers', () => {
    manifest({
      inputs: { actions: { move: 'stick', aim: 'stick', throttle: 'axis', jump: 'button' } },
      portable: portable({ pad: { jump: 'start' } }),
    });
    expect(checkPortable(game, 'mini').findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['reserved-button', 'handheld-axis', 'unreachable-stick']),
    );
    manifest({ portable: portable({ pad: { jump: 'r2' } }) });
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({ code: 'unreachable-button', message: expect.stringContaining('r2') }),
    );
    expect(checkPortable(game, 'deck').ok).toBe(true);
  });

  it('reports a button sharing the D-pad with a synthesized stick', () => {
    manifest({ portable: portable({ pad: { jump: 'up' } }) });
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({
        code: 'pad-collision',
        message: expect.stringMatching(/up.*move.*jump/u),
      }),
    );
    expect(checkPortable(game, 'deck').ok).toBe(true);
  });
});

describe('source eligibility and persistence', () => {
  const workerManifest = (entry = 'src/mini/cpu-worker.ts') =>
    manifest({
      portable: portable({
        entries: {
          mini: {
            entry: 'src/main.ts',
            requires: [],
            worker: { entry, file: 'cpu-worker.mjs' },
          },
        },
      }),
    });

  it('checks the declared Mini worker with a separate local graph', () => {
    workerManifest();
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({ code: 'worker-entry-missing', profile: 'mini', file: 'gm.manifest.json' }),
    );
    write(
      'src/mini/cpu-worker.ts',
      `import { type ActionFrame } from '@ogm/contracts';
import knobs from '../../design/knobs.json' with { type: 'json' };
import { value } from './rules.js';
const id: ActionFrame | undefined = undefined;
export const input = [knobs, value, id];`,
    );
    write('design/knobs.json', { scale: 2 });
    write('src/mini/rules.ts', 'export const value = 2;');
    expect(checkPortable(game, 'mini').ok).toBe(true);

    write('src/mini/rules.ts', 'export const value = document.baseURI;');
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({ code: 'dom-global', profile: 'mini', file: 'src/mini/rules.ts', line: 1 }),
    );
    expect(checkPortable(game, 'deck').ok).toBe(true);
  });

  it('rejects unresolved, unsupported, symbolic and outside Mini worker modules', () => {
    workerManifest();
    mkdirSync(join(game, 'src/mini'), { recursive: true });
    write('private/rules.ts', 'export const value = 2;');
    symlinkSync('../../private', join(game, 'src/mini/linked'));
    write('src/mini/style.css', '.x {}');
    write(
      'src/mini/cpu-worker.ts',
      [
        "import './missing.js';",
        "import './style.css';",
        "import './linked/rules.ts';",
        "import '../../../external.ts';",
        "import 'zod';",
        'void import(`./${Date.now()}.js`);',
        "importScripts('./more.js');",
        "export { type External } from 'types-only';",
      ].join('\n'),
    );
    const result = checkPortable(game, 'mini');
    expect(result.ok).toBe(false);
    expect(result.findings.filter(({ severity }) => severity === 'error')).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
        expect.objectContaining({ code: 'worker-import', profile: 'mini', file: 'src/mini/cpu-worker.ts', line }),
      ),
    );
  });

  it('checks portability on worker files outside src', () => {
    workerManifest('workers/cpu.ts');
    write('workers/cpu.ts', "import './input.ts';\nprompt('initials');");
    write('workers/input.ts', "globalThis.addEventListener('keydown', () => {});");

    expect(checkPortable(game, 'mini').findings.filter(({ severity }) => severity === 'error')).toEqual([
      expect.objectContaining({ code: 'raw-key-listener', profile: 'mini', file: 'workers/input.ts', line: 1 }),
      expect.objectContaining({ code: 'text-prompt', profile: 'mini', file: 'workers/cpu.ts', line: 2 }),
    ]);
  });

  it.each(['workers/cpu.d.ts', 'workers/cpu.d.mts', 'export/cpu.ts', 'public/assets/cpu.ts'])(
    'rejects %s as both a worker entry and a runtime import',
    (entry) => {
      workerManifest(entry);
      write(entry, 'export {};');
      expect(checkPortable(game, 'mini').findings).toContainEqual(
        expect.objectContaining({ code: 'worker-entry-missing', profile: 'mini' }),
      );

      workerManifest('cpu.ts');
      write('cpu.ts', `import './${entry}';`);
      expect(checkPortable(game, 'mini').findings).toContainEqual(
        expect.objectContaining({ code: 'worker-import', profile: 'mini', file: 'cpu.ts', line: 1 }),
      );
    },
  );

  it('follows local renderer imports from simulation and no-DOM entries', () => {
    manifest({ portable: portable({ sim: ['src/sim/**'] }) });
    write('src/main.ts', "import './paint.js'; import './entry.mjs'; import './fallback.cjs'; import './style.css';");
    write('src/paint.tsx', 'export const paint = <div>{window.location.href}</div>;');
    write('src/entry.mts', 'export const path = document.baseURI;');
    write('src/fallback.cts', 'export const path = location; export const href = window.location.href;');
    write('src/sim/entry.ts', "import { engine } from './rules.js'; export const tick = engine;");
    write('src/sim/rules.ts', "export { Scene as engine } from 'three';");
    const findings = checkPortable(game, 'mini').findings;
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'forbidden-import', file: 'src/main.ts', line: 1, profile: 'mini' }),
        expect.objectContaining({ code: 'dom-global', file: 'src/paint.tsx', line: 1, profile: 'mini' }),
        expect.objectContaining({ code: 'dom-global', file: 'src/entry.mts', line: 1, profile: 'mini' }),
        expect.objectContaining({ code: 'dom-global', file: 'src/fallback.cts', line: 1, profile: 'mini' }),
        expect.objectContaining({ code: 'forbidden-import', file: 'src/sim/rules.ts', line: 1 }),
      ]),
    );
  });

  it('rejects traversal in restricted source paths', () => {
    manifest({ portable: portable({ sim: ['../src/**'], entries: { mini: { entry: '../main.ts', requires: [] } } }) });
    expect(checkPortable(game, 'mini').findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['sim-source-missing', 'profile-entry-missing']),
    );
  });

  it('finds text input, prompt, raw key events and undeclared score submissions by line', () => {
    manifest({ scoreboards: [{ key: 'score', title: 'Score', order: 'desc', unit: 'points' }] });
    write(
      'src/menu.tsx',
      [
        '// <input> in a comment',
        'const markup = <input />;',
        "const initials = document.createElement('input');",
        "window.prompt('initials');",
        "initials.addEventListener('keydown', () => {});",
        "host.scores.submit('wrong-board', 1);",
        "host.scores.submit('score', 1);",
        "window['onkeyup'] = () => {};",
      ].join('\n'),
    );
    const findings = checkPortable(game, 'deck').findings.filter(({ file }) => file === 'src/menu.tsx');
    expect(findings.map(({ code, line }) => [code, line])).toEqual([
      ['text-input', 2],
      ['text-input', 3],
      ['text-prompt', 4],
      ['raw-key-listener', 5],
      ['undeclared-scoreboard', 6],
      ['raw-key-listener', 8],
    ]);
  });

  it('requires a handheld save version and relates migrations to the declared version', () => {
    manifest({ saveSchema: undefined, migratesFrom: 2 });
    expect(checkPortable(game, 'mini').findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['save-schema-missing', 'save-migration-invalid']),
    );
    manifest({ saveSchema: 3, migratesFrom: 2 });
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({ code: 'save-migration-missing' }),
    );
    write('src/main.ts', 'export const game = { migrate(previous) { return previous; } };');
    expect(checkPortable(game, 'mini').ok).toBe(true);
  });

  it('validates ROM metadata and evaluates every profile without web presentation checks', () => {
    const cartridge = {
      standard: 1,
      targets: ['mini'],
      kind: 'rom',
      rom: { system: 'gba', file: 'cart/game.gba', sram: 'srm' },
    };
    manifest({
      portable: cartridge,
      saveSchema: undefined,
    });
    write('src/main.ts', "window.addEventListener('keydown', () => {});");
    for (const profile of profileSchema.options)
      expect(checkPortable(game, profile)).toEqual({ ok: true, profiles: [profile], findings: [] });
    manifest({ portable: { ...cartridge, rom: { ...cartridge.rom, file: '../cart.gba' } } });
    expect(checkPortable(game, 'mini').findings).toContainEqual(
      expect.objectContaining({
        code: 'portable-manifest-invalid',
        message: expect.stringContaining('portable.rom.file'),
      }),
    );
  });
});

describe('build asset budget evidence', () => {
  it('uses the requested tier and tightens the threshold with the declared budget', () => {
    manifest({ portable: portable({ budgets: { mini: { boot: 100 } } }) });
    expect(checkPortable(game, 'mini')).toMatchObject({
      ok: true,
      findings: [expect.objectContaining({ code: 'budget-report-missing' })],
    });
    write('public/assets/budget-report.json', [
      { profile: 'web', tier: 'desktop', bootBytes: 1000, bundleBytes: 1000 },
      { profile: 'mini', tier: 'mini', bootBytes: 110, bundleBytes: 1000 },
    ]);
    expect(checkPortable(game, 'mini')).toMatchObject({
      ok: true,
      findings: [expect.objectContaining({ code: 'asset-budget', severity: 'warning' })],
    });
    write('public/assets/budget-report.json', [{ profile: 'mini', tier: 'mini', bootBytes: 126, bundleBytes: 1000 }]);
    expect(checkPortable(game, 'mini')).toMatchObject({
      ok: false,
      findings: [expect.objectContaining({ code: 'asset-budget', severity: 'error' })],
    });
  });

  it('uses legacy boot tier metrics and refuses a malformed newer report', () => {
    manifest();
    write('public/assets/budget.json', [{ tier: 'desktop', phase: 'boot', bytes: 100, gpuTexMB: 2, maxTexture: 4096 }]);
    expect(checkPortable(game, 'deck').findings).toContainEqual(
      expect.objectContaining({ code: 'asset-budget', message: expect.stringContaining('maxTexture') }),
    );
    write('public/assets/budget-report.json', [{ profile: 'deck', tier: 'desktop', bootBytes: 'broken' }]);
    expect(checkPortable(game, 'deck').findings).toContainEqual(
      expect.objectContaining({ code: 'budget-report-invalid' }),
    );
  });

  it('checks legacy texture metrics even when the profile budget report supplies bytes', () => {
    manifest();
    write('public/assets/budget-report.json', [{ profile: 'deck', tier: 'desktop', bootBytes: 100, bundleBytes: 100 }]);
    write('public/assets/budget.json', [{ tier: 'desktop', phase: 'boot', bytes: 1e9, gpuTexMB: 2, maxTexture: 4096 }]);
    const result = checkPortable(game, 'deck');
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: 'asset-budget',
        file: 'public/assets/budget.json',
        message: expect.stringContaining('maxTexture'),
      }),
    ]);
  });
});
