import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { afterEach, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';
import { syncInventory } from '../src/commands/decisions/sync.js';
import {
  answeredOverlap,
  inventoryFile,
  inventoryRecords,
  readInventory,
  withSharedEntries,
} from '../src/decision-inventory.js';

const data = [
  {
    id: 'enemy-style',
    area: 'Enemies',
    question: 'Which enemies?',
    why: 'Sets combat tone.',
    options: [
      { label: 'Slimes', media: 'chat-slimes' },
      { label: 'Golems', media_needed: 'golem still' },
    ],
    recommendation: 'Slimes: the pack includes a walk and attack sheet.',
    sources: ['brief.md'],
    ticket: 71,
    status: 'open',
    answer: null,
    answered_at: null,
  },
];
const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';

function game() {
  const root = tempDir('gm-decisions-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, '.gm', 'context'), { recursive: true });
  writeFileSync(join(root, '.gm', 'context', 'ticket'), '71');
  mkdirSync(join(root, 'docs', basename(root)), { recursive: true });
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'docs', basename(root), 'decisions.json'), JSON.stringify(data));
  return root;
}

describe('gm decisions', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps a nested game inventory separate from a root game inventory', async () => {
    const root = game();
    const nested = join(root, 'games', 'demo');
    mkdirSync(join(nested, 'docs'), { recursive: true });
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'root-only' }]));
    writeFileSync(join(nested, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'nested-only' }]));
    const result = await gm(['decisions', 'next', '--ticket', '71', '--json'], { cwd: nested });
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('nested-only');
    expect(result.out.join('\n')).not.toContain('root-only');

    rmSync(join(nested, 'docs', 'decisions.json'));
    expect(inventoryFile(root, 'demo')).toBe(join(root, 'docs', 'demo', 'decisions.json'));
    expect(inventoryRecords(root, 'demo')).toEqual([]);
  });
  it('uses named inventories even when the folder has no gm manifest', () => {
    const root = game();
    const nested = join(root, 'games', 'demo');
    mkdirSync(join(nested, 'docs'), { recursive: true });
    mkdirSync(join(root, 'docs', 'shared-game'), { recursive: true });
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'root-only' }]));
    writeFileSync(join(nested, 'package.json'), '{}');
    writeFileSync(join(nested, 'manifest.json'), '{}');
    writeFileSync(join(nested, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'nested-only' }]));
    writeFileSync(
      join(root, 'docs', 'shared-game', 'decisions.json'),
      JSON.stringify([{ ...data[0], id: 'shared-only' }]),
    );
    expect(inventoryRecords(root, 'demo').map(({ entry }) => (entry as { id: string }).id)).toEqual(['nested-only']);
    expect(inventoryRecords(root, 'shared-game').map(({ entry }) => (entry as { id: string }).id)).toEqual([
      'shared-only',
    ]);
    rmSync(join(nested, 'docs', 'decisions.json'));
    expect(inventoryRecords(root, 'demo')).toEqual([]);
  });
  it('keeps a root inventory when a nested folder shares the checkout name', async () => {
    const root = game();
    const nested = join(root, 'games', basename(root));
    mkdirSync(join(nested, 'docs'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'root-only' }]));
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    writeFileSync(join(nested, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'nested-only' }]));
    const result = await gm(['decisions', 'next', '--ticket', '71', '--json'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('root-only');
    expect(result.out.join('\n')).not.toContain('nested-only');
    expect((await gm(['decisions', 'render'], { cwd: root })).code).toBe(0);
    expect((await gm(['decisions', 'check'], { cwd: root })).code).toBe(0);
  });

  it('keeps answered and PR-review lookups on the resolved root inventory', () => {
    const root = game();
    const slug = basename(root);
    const nested = join(root, 'games', slug);
    mkdirSync(join(nested, 'docs'), { recursive: true });
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    writeFileSync(join(nested, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'nested-only' }]));
    const rootFile = join(root, 'docs', 'decisions.json');
    writeFileSync(
      rootFile,
      JSON.stringify([
        { ...data[0], id: 'root-answer', status: 'answered', answer: 'Slimes', answered_at: '2026-12-01' },
      ]),
    );
    expect(answeredOverlap(root, { id: 'root-answer', topic: 'Enemies', question: 'Which enemies?' }).repeats).toEqual([
      expect.objectContaining({ id: 'root-answer', answer_source: 'docs/decisions.json' }),
    ]);
    expect(withSharedEntries(root, slug, readInventory(rootFile), true).map((decision) => decision.id)).toEqual([
      'root-answer',
    ]);
    rmSync(rootFile);
    rmSync(join(root, 'docs', slug, 'decisions.json'));
    expect(inventoryFile(root, slug, true)).toBe(rootFile);
    expect(inventoryRecords(root, slug, true)).toEqual([]);
  });

  it('uses the standalone inventory for a registered slug different from the checkout name', () => {
    const root = game();
    mkdirSync(join(root, 'docs', 'registered-game'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'root-only' }]));
    writeFileSync(
      join(root, 'docs', 'registered-game', 'decisions.json'),
      JSON.stringify([{ ...data[0], id: 'legacy-only' }]),
    );
    expect(inventoryRecords(root, 'registered-game').map(({ entry }) => (entry as { id: string }).id)).toEqual([
      'root-only',
    ]);
  });

  it('uses the registered slug for a scoped standalone legacy inventory', async () => {
    const root = game();
    const slug = 'registered-game';
    const token = `${Buffer.from(JSON.stringify({ game: slug })).toString('base64url')}.signature`;
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token }));
    const legacy = join(root, 'docs', slug);
    mkdirSync(legacy);
    writeFileSync(join(legacy, 'decisions.json'), JSON.stringify([{ ...data[0], id: 'registered-enemies' }]));

    const result = await gm(['decisions', 'next', '--ticket', '71'], { cwd: root });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out.join('\n')).decisions).toEqual([
      expect.objectContaining({ id: 'registered-enemies' }),
    ]);
    expect((await gm(['decisions', 'render'], { cwd: root })).code).toBe(0);
    expect(readFileSync(join(legacy, 'decisions.md'), 'utf8')).toContain('registered-enemies');
  });

  it('refuses an ambiguous named game inventory when root and folder are both game candidates', () => {
    const root = game();
    const nested = join(root, 'games', 'demo');
    mkdirSync(join(nested, 'docs'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'root-only' }]));
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    writeFileSync(join(nested, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'nested-only' }]));
    expect(() => inventoryRecords(root, 'demo')).toThrow('ambiguous game location');
  });
  it('uses a standalone fork inventory at its root regardless of checkout name', async () => {
    const root = game();
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'fork-enemies' }]));
    const result = await gm(['decisions', 'next', '--ticket', '71', '--json'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('fork-enemies');
    expect(result.out.join('\n')).not.toContain('enemy-style');
  });
  it('uses the root inventory for a validated manifest-only game', async () => {
    const root = game();
    rmSync(join(root, 'gm.manifest.json'));
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({
        id: 'fixture',
        sdk: '^1.0.0',
        title: 'Fixture',
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
        view: 'topdown',
        dimension: '2d',
        capabilities: [],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        saves: false,
        overrides: { aliases: {}, retired: [] },
      }),
    );
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ ...data[0], id: 'fork-enemies' }]));
    const result = await gm(['decisions', 'next', '--ticket', '71', '--json'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('fork-enemies');
    expect(result.out.join('\n')).not.toContain('enemy-style');
    expect((await gm(['decisions', 'render'], { cwd: root })).code).toBe(0);
    expect(readFileSync(join(root, 'docs', 'decisions.md'), 'utf8')).toContain('fork-enemies');
  });
  it('warns with invalid entry ids and renders the valid entries', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(
      file,
      JSON.stringify([
        { ...data[0], why: 'A | B' },
        { ...data[0], id: 'broken', options: [] },
      ]),
    );
    const result = await gm(['decisions', 'render'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('warning: invalid decision broken');
    const markdown = readFileSync(join(root, 'docs', basename(root), 'decisions.md'), 'utf8');
    expect(markdown).toContain('enemy-style');
    expect(markdown).toContain('A \\| B');
    expect(markdown).toContain('brief.md');
    expect(markdown).not.toContain('broken');
  });
  it('renders by area, then rejects stale markdown', async () => {
    const root = game();
    expect(await gm(['decisions', 'render'], { cwd: root })).toMatchObject({ code: 0 });
    const check = await gm(['decisions', 'check'], { cwd: root });
    expect(check.code).toBe(0);
    expect(readFileSync(join(root, 'docs', basename(root), 'decisions.md'), 'utf8')).toContain('## Enemies');
    writeFileSync(join(root, 'docs', basename(root), 'decisions.md'), 'stale');
    expect((await gm(['decisions', 'check'], { cwd: root })).err.join('\n')).toContain('stale');
  });

  it('creates the inventory directory when rendering a valid root inventory', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = readFileSync(file, 'utf8');
    execFileSync('rm', ['-rf', join(root, 'docs', basename(root))]);
    mkdirSync(join(root, 'docs'), { recursive: true });
    mkdirSync(join(root, 'docs', basename(root)), { recursive: true });
    writeFileSync(file, inventory);
    expect(await gm(['decisions', 'render'], { cwd: root })).toMatchObject({ code: 0 });
    expect(readFileSync(join(root, 'docs', basename(root), 'decisions.md'), 'utf8')).toContain('## Enemies');
  });

  it('lists open decisions assigned to a ticket as JSON', async () => {
    const root = game();
    const result = await gm(['decisions', 'next', '--ticket', '71'], { cwd: root });
    expect(JSON.parse(result.out[0]!)).toMatchObject({ ticket: '71', decisions: [{ id: 'enemy-style' }] });
  });

  it('includes decisions linked from a ticket body before ticket numbers are written into the inventory', async () => {
    const root = game();
    const inventory = structuredClone(data);
    inventory[0]!.ticket = null;
    writeFileSync(join(root, 'docs', basename(root), 'decisions.json'), JSON.stringify(inventory));
    writeFileSync(join(root, 'ticket.md'), '## Creator decisions\n- enemy-style\n');
    const result = await gm(['decisions', 'next', '--ticket', '71', '--body', 'ticket.md'], { cwd: root });
    expect(JSON.parse(result.out[0]!)).toMatchObject({ decisions: [{ id: 'enemy-style' }] });
  });

  it('refuses to raise an option without media and names it', async () => {
    const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: game() });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('Golems');
  });

  it('rejects a new media pick with fewer than eight options before posting', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(
      file,
      JSON.stringify([
        {
          ...data[0],
          area: 'audio',
          options: ['A', 'B', 'C'].map((label) => ({ label, media: `chat:${label}` })),
          recommendation: 'A: best',
        },
      ]),
    );
    const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('at least eight media options');
  });

  it('caps a mock-phase image decision at three options and raises three (#2258)', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(
      join(root, 'look.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const mock = (labels: string) => [
      {
        ...data[0],
        phase: 'mock',
        options: labels.split('').map((label) => ({ label, media: 'look.png' })),
        recommendation: 'A: best',
      },
    ];
    writeFileSync(file, JSON.stringify(mock('ABCD')));
    const four = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root });
    expect(four.code).toBe(2);
    expect(four.err.join('\n')).toContain('at most 3 options');
    writeFileSync(file, JSON.stringify(mock('ABC')));
    const three = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root });
    expect(three.code, three.err.join('\n')).toBe(0);
    expect(JSON.parse(three.out[0]!).emit_event.payload.options).toHaveLength(3);
  });

  it('raises workspace PNG choices without a build job', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(
      join(root, 'look.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
    writeFileSync(
      file,
      JSON.stringify([
        {
          ...data[0],
          options: 'ABCDEFGH'.split('').map((label) => ({ label, media: 'look.png' })),
          recommendation: 'A: best',
        },
      ]),
    );
    const result = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    const options = JSON.parse(result.out[0]!).emit_event.payload.options;
    expect(options).toHaveLength(8);
    expect(
      options.every((option: { media: { locator: string }[] }) => option.media[0]?.locator.includes('/review/71/')),
    ).toBe(true);
  });

  it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
    'raises workspace audio as typed playable media (requires ffmpeg)',
    async () => {
      const root = game();
      const file = join(root, 'docs', basename(root), 'decisions.json');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.1',
        join(root, 'cue.wav'),
      ]);
      writeFileSync(
        file,
        JSON.stringify([
          {
            ...data[0],
            area: 'audio',
            options: 'ABCDEFGH'.split('').map((label) => ({ label, media: 'cue.wav' })),
            recommendation: 'A: best',
          },
        ]),
      );
      const result = await gm(['decisions', 'raise', 'enemy-style', '--json'], {
        cwd: root,
        env: { GM_JOB: JOB_ID, AIUR_HOOK_TICKET_IDENTIFIER: '71' },
      });
      expect(result.code, result.err.join('\n')).toBe(0);
      const event = JSON.parse(result.out[0]!).emit_event.payload;
      expect(event.context.long_context_markdown).toContain('gm-choice-kind:audio');
      expect(event.options).toHaveLength(8);
      expect(
        event.options.every(
          (option: { media: { kind: string; locator: string }[] }) =>
            option.media[0]?.kind === 'audio' && option.media[0]?.locator.startsWith(join(root, 'review', '71') + '/'),
        ),
      ).toBe(true);
    },
    120_000,
  );

  it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
    'refuses an undecodable audio choice before opening the Command (requires ffmpeg)',
    async () => {
      const root = game();
      const file = join(root, 'docs', basename(root), 'decisions.json');
      writeFileSync(join(root, 'bad.wav'), 'not audio');
      writeFileSync(
        file,
        JSON.stringify([
          {
            ...data[0],
            area: 'audio',
            options: 'ABCDEFGH'.split('').map((label) => ({ label, media: 'bad.wav' })),
            recommendation: 'A: best',
          },
        ]),
      );
      const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root, env: { GM_JOB: JOB_ID } });
      expect(result.code).not.toBe(0);
      expect(result.err.join('\n')).toContain('review audio failed validation');
      expect(JSON.parse(readFileSync(file, 'utf8'))[0].status).toBe('open');
    },
    120_000,
  );

  it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
    'refuses audio whose bytes do not match its extension (requires ffmpeg)',
    async () => {
      const root = game();
      const file = join(root, 'docs', basename(root), 'decisions.json');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.1',
        join(root, 'cue.wav'),
      ]);
      writeFileSync(join(root, 'wrong.mp3'), readFileSync(join(root, 'cue.wav')));
      writeFileSync(
        file,
        JSON.stringify([
          {
            ...data[0],
            area: 'audio',
            options: 'ABCDEFGH'.split('').map((label) => ({ label, media: 'wrong.mp3' })),
            recommendation: 'A: best',
          },
        ]),
      );
      const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root, env: { GM_JOB: JOB_ID } });
      expect(result.code).not.toBe(0);
      expect(result.err.join('\n')).toContain('review audio failed validation');
    },
    120_000,
  );

  it('refuses to raise a gameplay inventory decision without a published play link', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(file, JSON.stringify([{ ...data[0], kind: 'gameplay' }]));
    const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('ship your recommendation');
    expect(JSON.parse(readFileSync(file, 'utf8'))[0].status).toBe('open');
  });

  it('raises a gameplay inventory decision with a published play link', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const image = join(root, 'gameplay.png');
    writeFileSync(
      image,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const inventory = [
      {
        ...data[0],
        kind: 'gameplay',
        play_link: 'https://example.test/play/demo?scenario=test',
        options: [
          { label: 'Slimes', media: image, playable: 'scenario=test&speed=slow' },
          { label: 'Golems', media: image, playable: 'scenario=test&speed=fast' },
        ],
      },
    ];
    writeFileSync(file, JSON.stringify(inventory));
    const result = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!).emit_event.payload.context.long_context_markdown).toContain(
      'gm-play-link:https://example.test/play/demo?scenario=test',
    );
  });

  it('requires a structured recommendation before raising a legacy decision', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(
      file,
      JSON.stringify([{ ...data[0], recommendation: 'Slimes', recommendation_reason: 'Already chosen' }]),
    );
    const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('option: reason');
  });

  it('rejects a legacy decision with too few options before posting media', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(file, JSON.stringify([{ ...data[0], mode: 'pick-one', options: [data[0]!.options[0]] }]));
    const result = await gm(['decisions', 'raise', 'enemy-style'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('at least two options');
  });

  it('raises inventory options through gm decide as a non-blocking Command', async () => {
    const root = game();
    const inventoryFile = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    const chatMedia = [];
    for (const [index, label] of [
      'Slimes',
      'Golems',
      'Bats',
      'Wolves',
      'Orcs',
      'Spiders',
      'Ghosts',
      'Rats',
    ].entries()) {
      const image = join(root, `option-${index}.png`);
      writeFileSync(image, `image ${index}`);
      const posted = await gm(['chat', 'post', '--job', JOB_ID, '--text', label, '--image', image], { cwd: root });
      chatMedia.push(posted.out[0]!);
    }
    inventory[0]!.options = ['Slimes', 'Golems', 'Bats', 'Wolves', 'Orcs', 'Spiders', 'Ghosts', 'Rats'].map(
      (label, index) => ({ label, media: `chat:${chatMedia[index]!}` }),
    );
    writeFileSync(inventoryFile, JSON.stringify(inventory));
    const result = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root, env: { GM_JOB: JOB_ID } });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!).emit_event.payload).toMatchObject({
      blocking: false,
      recommendation: { reason: 'the pack includes a walk and attack sheet.' },
    });
    expect(JSON.parse(readFileSync(inventoryFile, 'utf8'))[0].status).toBe('asked');
    expect(JSON.parse(readFileSync(join(root, 'design', 'decisions.json'), 'utf8')).decisions).toHaveLength(1);
  });

  it('answers an inventory decision and records the timestamp', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    inventory[0]!.options[1] = { label: 'Golems', media: 'chat:chat-golems' };
    writeFileSync(file, JSON.stringify(inventory));
    const unasked = await gm(['decisions', 'answer', 'enemy-style', 'Golems'], { cwd: root });
    expect(unasked.code).toBe(2);
    expect(unasked.err.join('\n')).toContain('has not been asked');
    inventory[0]!.status = 'asked';
    writeFileSync(file, JSON.stringify(inventory));
    const result = await gm(['decisions', 'answer', 'enemy-style', 'Golems', '--note', 'likes the darker look'], {
      cwd: root,
    });
    expect(result.code).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))[0]).toMatchObject({
      status: 'answered',
      answer: 'Golems: likes the darker look',
    });
  });

  it("records an approved round's reusable outputs so later tickets build on them (#1311)", async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    inventory[0]!.options[1] = { label: 'Golems', media: 'chat:chat-golems' };
    inventory[0]!.status = 'asked';
    writeFileSync(file, JSON.stringify(inventory));
    const orphan = await gm(['decisions', 'answer', 'enemy-style', 'Golems', '--generator', 'gen.py'], { cwd: root });
    expect(orphan.code).toBe(2);
    expect(JSON.parse(readFileSync(file, 'utf8'))[0].status).toBe('asked');
    const args = ['decisions', 'answer', 'enemy-style', 'Golems', '--reuse', 'src/golem.ts', '--reuse', 'review/9/'];
    const result = await gm([...args, '--generator', 'scripts/golem.py', '--reuse-note', 'Recolour per biome'], {
      cwd: root,
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))[0].reuse).toEqual({
      paths: ['src/golem.ts', 'review/9/'],
      generator: 'scripts/golem.py',
      notes: 'Recolour per biome',
    });
  });

  it('raises creator inventory decisions and stores the ledger command id', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    for (const [index, label] of [
      'Slimes',
      'Golems',
      'Bats',
      'Wolves',
      'Orcs',
      'Spiders',
      'Ghosts',
      'Rats',
    ].entries()) {
      const image = join(root, `raise-option-${index}.png`);
      writeFileSync(image, `image ${index}`);
      const posted = await gm(['chat', 'post', '--job', JOB_ID, '--text', label, '--image', image], { cwd: root });
      inventory[0]!.options[index] = { label, media: `chat:${posted.out[0]!}` };
    }
    writeFileSync(file, JSON.stringify(inventory));
    const raised = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root, env: { GM_JOB: JOB_ID } });
    expect(raised.code, raised.err.join('\n')).toBe(0);
    expect(JSON.parse(raised.out[0]!).emit_event.payload.context.long_context_markdown).toContain(
      'gm-audience:creator',
    );
    expect(JSON.parse(raised.out[0]!).emit_event.payload.questions).toEqual([{ multi_select: true }]);
    expect(JSON.parse(readFileSync(file, 'utf8'))[0].command_id).toMatch(/^cp_/);
  });

  it('synchronizes note-only and multi-like review answers once, preserving the note text', () => {
    const inventory = structuredClone(data);
    inventory[0]!.status = 'asked';
    inventory[0]!.command_id = 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    const decision = (answers: unknown[], notes?: string, commandId = inventory[0]!.command_id) => ({
      decision_id: 'decision-1',
      question: inventory[0]!.question,
      decision_status: 'answered',
      context: { long_context_markdown: `<!-- gm-command:${commandId} -->` },
      answer: {
        custom_response: JSON.stringify({
          kind: 'question_answers',
          answers,
          ...(notes === undefined ? {} : { notes }),
        }),
      },
    });
    const multi = decision(
      [
        { option_id: 'golems', verdict: 'like', note: '  bigger  ' },
        { option_id: 'slimes', verdict: 'like' },
      ],
      'global note',
    );
    expect(syncInventory({ inventory, decisions: [multi], now: () => '2026-11-21T00:00:00.000Z' })).toBe(1);
    expect(inventory[0]).toMatchObject({
      status: 'answered',
      answer: 'Golems:   bigger  , Slimes: global note',
      answered_at: '2026-11-21T00:00:00.000Z',
    });
    expect(syncInventory({ inventory, decisions: [multi] })).toBe(0);

    const noteOnly = structuredClone(data);
    noteOnly[0]!.status = 'asked';
    noteOnly[0]!.command_id = 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    expect(
      syncInventory({
        inventory: noteOnly,
        decisions: [decision([], 'Just the note', noteOnly[0]!.command_id!)],
        now: () => '2026-11-21T00:00:00.000Z',
      }),
    ).toBe(1);
    expect(noteOnly[0]!.answer).toBe('Just the note');

    const colonNote = structuredClone(data);
    colonNote[0]!.status = 'asked';
    colonNote[0]!.command_id = 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    expect(
      syncInventory({
        inventory: colonNote,
        decisions: [decision([], 'Kevin: use the blue one', colonNote[0]!.command_id!)],
      }),
    ).toBe(1);
    expect(colonNote[0]!.answer).toBe('Kevin: use the blue one');
  });

  it('loads answered decisions from the local Aiur registry and writes inventory state', async () => {
    const root = game();
    const home = tempDir('gm-decisions-home-');
    mkdirSync(join(home, '.aiur'), { recursive: true });
    const token = join(home, '.aiur', 'token');
    writeFileSync(token, 'local-token');
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    inventory[0]!.status = 'asked';
    inventory[0]!.command_id = 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    inventory[0]!.options[1] = { label: 'Golems', media: 'chat-golems' };
    writeFileSync(file, JSON.stringify(inventory));
    writeFileSync(
      join(home, '.aiur', 'remote-instances.yaml'),
      `instances:\n  game:\n    url: http://127.0.0.1:43123\n    token_file: ${token}\n`,
    );
    const response = {
      decisions: [
        {
          decision_id: 'decision-1',
          version: 2,
          ticket: { identifier: 'OGM-1' },
          kind: 'direction_checkpoint',
          authority: 'supervisor_allowed',
          blocking: false,
          reversibility: 'reversible',
          question: 'Which enemies?',
          options: [],
          context: { long_context_markdown: '<!-- gm-command:cp_01ARZ3NDEKTSV4RRFFQ69G5FAV -->' },
          answer: {
            custom_response: JSON.stringify({
              kind: 'question_answers',
              answers: [{ option_id: 'golems', verdict: 'like', note: 'bigger' }],
              notes: 'Use these in the tower',
            }),
          },
          created_at: '2026-11-21T00:00:00.000Z',
          decision_status: 'answered',
        },
      ],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(response), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await gm(['decisions', 'sync'], { cwd: root, home });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(readFileSync(file, 'utf8'))[0]).toMatchObject({
      status: 'answered',
      answer: 'Golems: bigger: Use these in the tower',
      answered_at: expect.any(String),
      command_id: null,
    });
  });

  it('synchronizes an inventory after a command was already submitted', async () => {
    const root = game();
    const file = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = structuredClone(data);
    for (const [index, label] of ['Slimes', 'Golems'].entries()) {
      const image = join(root, `retry-option-${index}.png`);
      writeFileSync(image, `image ${index}`);
      const posted = await gm(['chat', 'post', '--job', JOB_ID, '--text', label, '--image', image], { cwd: root });
      inventory[0]!.options[index] = { label, media: `chat:${posted.out[0]!}` };
    }
    const mediaIds = inventory[0]!.options.map((option) => option.media!.slice('chat:'.length));
    const first = await gm(
      [
        'decide',
        '--topic',
        'Enemies choice',
        '--question',
        'Which enemies?',
        '--choice-kind',
        'confirmation',
        '--option',
        'slimes=Slimes',
        '--option',
        'golems=Golems',
        '--media',
        `slimes=${mediaIds[0]}`,
        '--media',
        `golems=${mediaIds[0]}`,
        '--recommend',
        'slimes',
        '--reason',
        'Fits the pack.',
        '--json',
      ],
      { cwd: root, env: { GM_JOB: JOB_ID } },
    );
    expect(first.code, first.err.join('\n')).toBe(0);
    writeFileSync(file, JSON.stringify(inventory));
    const retry = await gm(['decisions', 'raise', 'enemy-style', '--json'], { cwd: root, env: { GM_JOB: JOB_ID } });
    expect(retry.code, retry.err.join('\n')).toBe(0);
    expect(retry.out.join('\n')).toContain('already asked');
    expect(JSON.parse(readFileSync(file, 'utf8'))[0].status).toBe('asked');
  });

  it('gates creator-visible PR changes on a prototype review section', async () => {
    const root = game();
    const inventoryFile = join(root, 'docs', basename(root), 'decisions.json');
    const inventory = JSON.parse(JSON.stringify(data)) as Array<Record<string, unknown>>;
    for (const id of ['map-style', 'loot-style', 'inventory-ui'])
      inventory.push({
        ...inventory[0]!,
        id,
        status: 'answered',
        answer: 'Slimes',
        answered_at: '2026-01-01T00:00:00Z',
      });
    writeFileSync(inventoryFile, JSON.stringify(inventory));
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'game.ts'), 'export const visible = true;\n');
    git('add', '-A');
    git('commit', '-qm', 'visible change');
    const body = join(root, 'pr.md');
    const related = '\n## Related work\nReused: none\nOverlap: none found\nVerdict: build\n';
    writeFileSync(body, 'Closes #71\n');
    const missing = await gm(['check', '--body', 'pr.md', '--base', 'origin/main'], { cwd: root });
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain('Prototype review');
    /* The waiver with a reason must pass here too, or publish accepts a body the PR gate rejects (#1250). */
    writeFileSync(body, 'Closes #71\n\nPrototype review: none (mock images only; no playable change)\n' + related);
    const waived = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(JSON.parse(waived.out[0]!).prototypeReview.problems).toEqual([]);
    writeFileSync(
      body,
      'Closes #71\n\n## Creator decisions\n- enemy-style\n\n## Prototype review\nPlay: https://example.test/g/g_1?mode=edit&build=build_1&scenario=wave-3\nClip: clip.mp4\nWorks now: move.\nKnown limitations: none.\nWeigh in on: enemy-style, map-style, loot-style, inventory-ui.\n',
    );
    const open = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(open.code).toBe(1);
    expect(JSON.parse(open.out[0]!).ok).toBe(false);
    expect(JSON.parse(open.out[0]!).prototypeReview.problems.join('\n')).toContain('enemy-style is still open');
    writeFileSync(
      body,
      'Closes #71\n\n## Prototype review\nPlay: https://example.test/g/g_1?mode=edit&build=build_1&scenario=wave-3\nClip: clip.mp4\nWorks now: move.\nKnown limitations: none.\nWeigh in on: enemy-style, map-style, loot-style, inventory-ui.\n' +
        related,
    );
    const reviewed = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(JSON.parse(reviewed.out[0]!).prototypeReview.problems).toEqual([]);
    /* Kevin, #1278: a games-host play link throws the home-screen app out to the browser; reviews open the editor. */
    const review = (play: string) =>
      `Closes #71\n\n## Prototype review\nPlay: ${play}\nClip: clip.mp4\nWorks now: move.\nKnown limitations: none.\nWeigh in on: enemy-style, map-style, loot-style, inventory-ui.\n${related}`;
    for (const hosted of [
      'https://host.example.ts.net:10000/g/g_1/build_1/',
      'https://games.example.test/g/g_1/build_1/',
    ]) {
      writeFileSync(body, review(hosted));
      const result = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out[0]!).prototypeReview.problems.join('\n')).toContain('Play links the games host');
    }
    writeFileSync(body, review('https://app.example.test/g/g_1?mode=edit'));
    const headOnly = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(JSON.parse(headOnly.out[0]!).prototypeReview.problems.join('\n')).toContain('without the reviewed build');
    /* Kevin, #1281: a review plays the slice it reviews, never from the title; the Play link names its scenario. */
    writeFileSync(body, review('https://app.example.test/g/g_1?mode=edit&build=build_1'));
    const fromTitle = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(JSON.parse(fromTitle.out[0]!).prototypeReview.problems.join('\n')).toContain('starts no scenario');
    writeFileSync(body, review('https://app.example.test/g/g_1?mode=edit&build=build_1&scenario=town%2Flantern-dusk'));
    const inApp = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(JSON.parse(inApp.out[0]!).prototypeReview.problems).toEqual([]);
  });

  it('reports unreadable review inputs as failed PR gate results', async () => {
    const root = game();
    const body = join(root, 'pr.md');
    writeFileSync(body, '## Creator decisions\n- enemy-style\n');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'game.ts'), 'export const visible = true;\n');
    git('add', '-A');
    git('commit', '-qm', 'visible change');
    const inventoryFile = join(root, 'docs', basename(root), 'decisions.json');
    writeFileSync(inventoryFile, '{invalid');
    const invalidInventory = await gm(['check', '--body', 'pr.md', '--base', 'origin/main', '--json'], { cwd: root });
    expect(invalidInventory.code).toBe(1);
    expect(JSON.parse(invalidInventory.out[0]!).prototypeReview.problems.join('\n')).toContain(
      'invalid decision inventory',
    );
    const unreadableBody = await gm(['check', '--body', 'missing.md', '--base', 'origin/main', '--json'], {
      cwd: root,
    });
    expect(unreadableBody.code).toBe(1);
    expect(JSON.parse(unreadableBody.out[0]!).prototypeReview.problems[0]).toContain('cannot read PR body missing.md');
  });
});
