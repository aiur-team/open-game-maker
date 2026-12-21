import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { AssetProvenanceReceipt, LockEntry } from '@ogm/contracts';

import { SHEET, WALL } from './assets-fixture.js';
import { gm } from './helpers.js';
import { setup, sha } from './receipt-fixture.js';

/* Synthetic library pins (#3217): the sheet card's primary file and the wall card's model. */
const SHEET_PIN = 'a'.repeat(64);
const WALL_PIN = 'ed9fc37375fc85fa21dba37c688a140114ec3cb93ed4071c2abd145d375652e1';

async function game() {
  const ctx = await setup();
  const write = (path: string, bytes: string) => {
    writeFileSync(join(ctx.cwd, path), bytes);
    return sha(bytes);
  };
  const receipt = async (...args: string[]) => {
    const result = await gm(['sprite-forge', 'receipt', ...args], { cwd: ctx.cwd, env: ctx.env });
    expect(result.err, result.err.join('\n')).toEqual([]);
    expect(result.code).toBe(0);
    return JSON.parse(readFileSync(join(ctx.cwd, args[args.indexOf('--out') + 1]!), 'utf8')) as AssetProvenanceReceipt;
  };
  const register = async (path: string, file: string) => {
    const result = await gm(['assets', 'register', path, '--receipt', file, '--dry-run', '--game', 'g1'], ctx);
    expect(result.code, result.err.join('\n')).toBe(0);
    return JSON.parse(result.out.join('\n')) as LockEntry;
  };
  return { ...ctx, write, receipt, register };
}

const recipe = (output: string) => ({
  schema: 'ogm.sprite-recipe/1',
  set: 'example-generated',
  slug: 'rock',
  version: '1',
  scene: 'rock',
  seed: 3,
  parameters: { samples: 1 },
  views: 'N',
  output: 'rock_N.png',
  output_sha256: output,
  pixel_sha256: 'b'.repeat(64),
  rig_sha256: 'c'.repeat(64),
  blender_version: 'Blender 4.3.2',
  derived_from: [SHEET],
  agent: { backend: 'codex', model: 'test', effort: 'high' },
  skills: [{ name: 'gm-sprite-forge', version: '1' }],
  tools: [{ name: 'Blender', version: '4.3.2' }],
  scores: {},
  ticket: 3217,
  created_at: '2026-12-21T00:00:00Z',
  approved_by_creator: true,
  ai_generated: false,
  verdict_quote: 'Matches',
  materials: {},
  reference_card_ids: [WALL],
  prompt: null,
});

describe('gm sprite-forge receipt carries Sprite Forge and variant lineage to the intake writer (#3217)', () => {
  // Worked example: recolour one source sprite, crop a frame from it, then lay the frame out on a contact sheet.
  it('ties a cropped frame to its recolour and source pin, and keeps a style guide a reference', async () => {
    const g = await game();
    const recoloured = g.write('art/ui/hero-red.png', 'recoloured');
    await g.receipt(
      'art/ui/hero-red.png',
      '--source',
      SHEET,
      '--reference',
      WALL,
      '--action',
      'recolour',
      '--out',
      'red.json',
    );
    const frameSha = g.write('art/ui/hero-frame.png', 'frame');
    const frame = await g.receipt(
      'art/ui/hero-frame.png',
      '--parent',
      'red.json',
      '--action',
      'crop',
      '--out',
      'frame.json',
    );

    expect(frame.output).toEqual({ kind: 'sprite', path: 'art/ui/hero-frame.png', sha256: frameSha });
    expect(frame.kind).toBe('derivative');
    expect(frame.inputs).toEqual([
      { role: 'contributing', id: SHEET, pin: SHEET_PIN },
      { role: 'reference', id: WALL, pin: WALL_PIN },
    ]);
    expect(frame.actions).toEqual([
      { action: 'recolour', from: SHEET_PIN },
      { action: 'crop', from: recoloured },
    ]);
    const entry = await g.register('art/ui/hero-frame.png', 'frame.json');
    expect(entry).toMatchObject({ derived_from: [SHEET], provenance: { status: 'asserted' } });

    /* The guide is now placed on the sheet as pixels, so downstream it contributes. */
    g.write('art/ui/hero-sheet.png', 'contact-sheet');
    const sheet = await g.receipt(
      'art/ui/hero-sheet.png',
      ...['--parent', 'frame.json', '--source', WALL, '--action', 'contact-sheet', '--out', 'sheet.json'],
    );
    expect(sheet.kind).toBe('composition');
    expect(sheet.inputs).toEqual([
      { role: 'contributing', id: SHEET, pin: SHEET_PIN },
      { role: 'contributing', id: WALL, pin: WALL_PIN },
    ]);
    expect(sheet.actions?.slice(-2)).toEqual([
      { action: 'contact-sheet', from: frameSha },
      { action: 'contact-sheet', from: WALL_PIN },
    ]);
  });
});

describe('gm sprite-forge receipt reads recipes and generate2dsprite masters (#3217)', () => {
  it('reads an old recipe without source pins as review evidence that cannot clear the gate', async () => {
    const g = await game();
    const rendered = g.write('art/ui/rock.png', 'rock-render');
    writeFileSync(join(g.cwd, 'recipe.json'), JSON.stringify(recipe(rendered)));
    const old = await g.receipt('art/ui/rock.png', '--recipe', 'recipe.json', '--out', 'old.json');

    expect(old.inputs).toEqual([
      { role: 'contributing', id: SHEET },
      { role: 'reference', id: WALL },
    ]);
    expect(old.prompt).toEqual({ status: 'not-applicable' });
    expect(old.lineage).toBe('unresolved');
    const entry = await g.register('art/ui/rock.png', 'old.json');
    expect(entry).toMatchObject({ license: 'NOASSERTION', provenance: { status: 'unresolved' } });
    expect(entry.provenance?.gaps).toContain(`${SHEET} has no pin`);
  });

  it('captures the hash after pixel finish and ties it to the selected recipe output', async () => {
    const g = await game();
    const rendered = sha('rock-render');
    writeFileSync(
      join(g.cwd, 'recipe.json'),
      JSON.stringify({
        ...recipe(rendered),
        source_pins: [
          { id: SHEET, sha256: SHEET_PIN },
          { id: WALL, sha256: WALL_PIN },
        ],
      }),
    );
    const finished = g.write('art/ui/rock.png', 'rock-finished');
    const unnamed = await gm(['sprite-forge', 'receipt', 'art/ui/rock.png', '--recipe', 'recipe.json'], g);
    expect(unnamed.code).toBe(2);

    const pinned = await g.receipt(
      'art/ui/rock.png',
      '--recipe',
      'recipe.json',
      '--action',
      'pixel-finish',
      '--out',
      'r.json',
    );
    expect(pinned.output.sha256).toBe(finished);
    expect(pinned.actions).toEqual([{ action: 'render' }, { action: 'pixel-finish', from: rendered }]);
    expect(await g.register('art/ui/rock.png', 'r.json')).toMatchObject({ provenance: { status: 'asserted' } });
  });

  it('translates a generate2dsprite master by reference digest and leaves an unknown reference unresolved', async () => {
    const g = await game();
    const master = (references: unknown[]) => ({
      schema: 'generate2dsprite.master.v1',
      route: 'codex',
      files: { master: { sha256: sha('master') }, source: { sha256: sha('take') }, prompt: { sha256: sha('p') } },
      references,
    });
    g.write('art/ui/hero.png', 'master');
    writeFileSync(
      join(g.cwd, 'known.json'),
      JSON.stringify(master([{ role: 'style', path: 'r.png', sha256: SHEET_PIN }])),
    );
    const known = await g.receipt('art/ui/hero.png', '--master', 'known.json', '--out', 'k.json');
    expect(known).toMatchObject({
      kind: 'generated',
      ai_generated: true,
      model: { provider: 'codex' },
      prompt: { status: 'recorded', ref: `prompt-sha256:${sha('p')}` },
      inputs: [{ role: 'reference', id: SHEET, pin: SHEET_PIN }],
      lineage: 'complete',
      actions: [{ action: 'generate' }, { action: 'approve', from: sha('take') }],
    });

    writeFileSync(
      join(g.cwd, 'unknown.json'),
      JSON.stringify(master([{ role: 'style', path: 'x.png', sha256: 'd'.repeat(64) }])),
    );
    const unknown = await g.receipt('art/ui/hero.png', '--master', 'unknown.json', '--out', 'u.json');
    expect(unknown).toMatchObject({ inputs: [], lineage: 'unresolved' });

    /* A broker-made master keeps the broker as producer through later steps, so the gate's scoped exception holds. */
    const brokered = { ...master([{ role: 'style', path: 'r.png', sha256: SHEET_PIN }]), route: 'mock-broker' };
    writeFileSync(join(g.cwd, 'brokered.json'), JSON.stringify(brokered));
    await g.receipt('art/ui/hero.png', '--master', 'brokered.json', '--out', 'b.json');
    g.write('art/ui/hero-crop.png', 'crop');
    const crop = await g.receipt('art/ui/hero-crop.png', '--parent', 'b.json', '--action', 'crop', '--out', 'c.json');
    expect(crop).toMatchObject({ producer: { name: 'mock-broker' }, inputs: [{ role: 'reference', id: SHEET }] });
  });
});
