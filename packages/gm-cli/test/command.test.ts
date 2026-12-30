import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { AgentOutboxLine, decisionKeyFromMarker, playablesFromMarker, reviewMetaFromMarker } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { preparedLibrary, WALL } from './assets-fixture.js';
import { gm, library, tempDir } from './helpers.js';

const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';

function workspace(): string {
  const root = tempDir('gm-command-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, '.gm', 'context'), { recursive: true });
  writeFileSync(join(root, '.gm', 'context', 'ticket'), '71');
  return root;
}

/** A `gh` that finds no comments on the ticket, so `gm decide`'s relayed-answer check never reads GitHub (#2152). */
function noComments(root: string): { PATH: string } {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'gh'), 0o755);
  return { PATH: `${bin}:${process.env.PATH}` };
}

function commandLine(root: string) {
  const raw = readFileSync(join(root, '.gm', 'outbox', 'command.jsonl'), 'utf8').trim();
  return AgentOutboxLine.parse(JSON.parse(raw));
}

function previews(root: string, ids: string[]): string[] {
  const file = join(root, 'playable-preview.png');
  writeFileSync(
    file,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  return ids.flatMap((id) => ['--preview', `${id}=${file}`]);
}

async function mediaFlags(root: string, options: string[] = ['a', 'b']): Promise<string[]> {
  const flags: string[] = [];
  let shared: string | undefined;
  for (const option of options) {
    if (options.length === 2 && shared) {
      flags.push('--media', `${option}=${shared}`);
      continue;
    }
    const image = join(root, `${option}.png`);
    writeFileSync(image, `preview ${option}`);
    const post = await gm(['chat', 'post', '--job', JOB_ID, '--text', `${option} preview`, '--image', image], {
      cwd: root,
    });
    shared = post.out[0]!;
    flags.push('--media', `${option}=${post.out[0]}`);
  }
  return options.length === 2 ? [...flags, '--choice-kind', 'confirmation'] : flags;
}

describe('gm command request', () => {
  it('writes option metadata and layout into the decision marker', async () => {
    const root = workspace();
    writeFileSync(
      join(root, 'a.meta.json'),
      JSON.stringify({ kind: 'image generation', model: 'gpt-image-1', cost_usd: 0.04 }),
    );
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=One',
        '--option',
        'b=Two',
        ...(await mediaFlags(root)),
        '--meta',
        'a=a.meta.json',
        '--row',
        'a=hero:candidate',
        '--json',
      ],
      { cwd: root },
    );
    expect(result).toMatchObject({ code: 0, err: [] });
    const printed = JSON.parse(result.out[0]) as {
      emit_event: { payload: { context: { long_context_markdown: string } } };
    };
    expect(reviewMetaFromMarker(printed.emit_event.payload.context.long_context_markdown).get('a')).toEqual({
      meta: { kind: 'image generation', model: 'gpt-image-1', cost_usd: 0.04 },
      layout: { row: 'hero', stage: 'candidate' },
    });
    expect(commandLine(root).payload.options[0]).toMatchObject({
      meta: { kind: 'image generation' },
      layout: { row: 'hero', stage: 'candidate' },
    });
  });

  it('writes two candidates with media and prints the correlated decision.requested call', async () => {
    const root = workspace();
    const events = join(root, 'events.jsonl');
    const media = await mediaFlags(root);

    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=Chunky',
        '--option',
        'b=Flat',
        ...media,
        '--recommend',
        'a',
        '--json',
      ],
      { cwd: root, env: { GM_EVENTS_FILE: events } },
    );

    expect(result).toMatchObject({ code: 0, err: [] });
    const printed = JSON.parse(result.out[0]) as {
      command_id: string;
      emit_event: { name: string; payload: Record<string, unknown> };
    };
    const line = commandLine(root);
    expect(printed.command_id).toMatch(/^cp_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(line.payload).toMatchObject({
      command_id: printed.command_id,
      question: 'Which look?',
      options: [
        { id: 'a', label: 'Chunky', media_id: media[1]!.split('=')[1] },
        { id: 'b', label: 'Flat', media_id: media[3]!.split('=')[1] },
      ],
      recommend: 'a',
      blocking: true,
    });
    expect(printed.emit_event).toMatchObject({
      name: 'decision.requested',
      payload: {
        question: 'Which look?',
        blocking: true,
        kind: 'direction_checkpoint',
        authority: 'supervisor_allowed',
        reversibility: 'reversible',
        recommendation: { option_id: 'a' },
      },
    });
    expect((printed.emit_event.payload.context as { long_context_markdown: string }).long_context_markdown).toContain(
      `gm-command:${printed.command_id}`,
    );
    expect(JSON.parse(readFileSync(events, 'utf8'))).toMatchObject({
      event: 'command.request',
      job_id: JOB_ID,
      payload: { kind: 'direction_checkpoint' },
    });
  });

  it('refuses a command when an option has no media', async () => {
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=Chunky',
        '--option',
        'b=Flat',
      ],
      { cwd: workspace() },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('option "a", "b" has no media');
  });

  it('refuses text-only chat posts as Command option media', async () => {
    const root = workspace();
    const text = await gm(['chat', 'post', '--job', JOB_ID, '--text', 'a preview'], { cwd: root });
    const media = await mediaFlags(root, ['b']);
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=Chunky',
        '--option',
        'b=Flat',
        '--media',
        `a=${text.out[0]}`,
        ...media,
      ],
      { cwd: root },
    );

    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('media for option "a" is a text post');
  });

  it('marks a lineup option whose provenance names a generated catalog pack', async () => {
    const root = workspace();
    const assets = library();
    const collectionPath = join(assets, 'packs', 'kenney-mini-dungeon', 'collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as Record<string, unknown>;
    collection.generation = { method: 'ai', tool: 'fixture generator' };
    writeFileSync(collectionPath, JSON.stringify(collection));
    const provenance = JSON.stringify({
      packs: ['kenney-mini-dungeon'],
      assets: [],
      generator: 'gm shot',
      built_at: '2026-11-09T00:00:00.000Z',
    });
    const media = await mediaFlags(root);

    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=Generated',
        '--option',
        'b=Authored',
        '--provenance',
        `a=${provenance}`,
        ...media,
      ],
      { cwd: root, env: { OGM_ASSETS_ROOT: assets } },
    );

    expect(result.code).toBe(0);
    expect(commandLine(root).payload.options).toEqual([
      {
        id: 'a',
        label: 'Generated',
        media_id: media[1]!.split('=')[1],
        provenance: JSON.parse(provenance),
        aiGenerated: true,
      },
      { id: 'b', label: 'Authored', media_id: media[3]!.split('=')[1] },
    ]);
  });

  it('resolves generated asset cards when a legacy lock lacks generation metadata', async () => {
    const root = workspace();
    const assets = preparedLibrary();
    const assetId = WALL;
    const cardPath = join(assets, 'packs', 'kenney-mini-dungeon', 'cards', 'wall.card.json');
    const card = JSON.parse(readFileSync(cardPath, 'utf8')) as Record<string, unknown>;
    card.generation = { method: 'ai', tool: 'fixture generator' };
    writeFileSync(cardPath, JSON.stringify(card));
    const env = { OGM_ASSETS_ROOT: assets };
    const used = await gm(['assets', 'use', assetId, '--family', 'chunky-low-poly', '--pov', 'iso'], {
      cwd: root,
      env,
    });
    expect(used, used.err.join('\n')).toMatchObject({ code: 0 });
    const lockPath = join(root, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
      assets: Array<{ meta?: { generation?: unknown } }>;
    };
    for (const asset of lock.assets) {
      if (asset.meta) delete asset.meta.generation;
    }
    writeFileSync(lockPath, JSON.stringify(lock));
    const provenance = JSON.stringify({
      packs: [],
      assets: [assetId],
      generator: 'gm shot',
      built_at: '2026-11-09T00:00:00.000Z',
    });
    const media = await mediaFlags(root);
    const args = [
      'command',
      'request',
      '--job',
      JOB_ID,
      '--question',
      'Which look?',
      '--option',
      'a=Generated',
      '--option',
      'b=Authored',
      '--provenance',
      `a=${provenance}`,
      ...media,
    ];

    expect((await gm(args, { cwd: root, env })).code).toBe(0);
    expect(commandLine(root).payload.options[0]).toMatchObject({ id: 'a', aiGenerated: true });

    rmSync(join(root, '.gm', 'outbox', 'command.jsonl'));
    writeFileSync(join(root, '.gm', 'game.json'), JSON.stringify({ allowAiGeneratedAssets: false }));
    const refused = await gm(args, { cwd: root, env });
    expect(refused.code).toBe(0);
    expect(commandLine(root).payload.options[0]).toMatchObject({ id: 'a', aiGenerated: true });
  });

  it.each([
    {
      name: 'command request',
      args: ['command', 'request', '--job', JOB_ID, '--question', 'Which look?'],
    },
    {
      name: 'decide',
      args: [
        'decide',
        '--job',
        JOB_ID,
        '--topic',
        'Dungeon look',
        '--question',
        'Which look?',
        '--recommend',
        'a',
        '--reason',
        'It fits the dungeon',
        '--playable',
        'a=look=generated',
        '--playable',
        'b=look=authored',
      ],
    },
  ])('allows generated options despite a legacy setting for $name', async ({ args }) => {
    const root = workspace();
    const assets = library();
    const collectionPath = join(assets, 'packs', 'kenney-mini-dungeon', 'collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as Record<string, unknown>;
    collection.generation = { method: 'ai', tool: 'fixture generator' };
    writeFileSync(collectionPath, JSON.stringify(collection));
    mkdirSync(join(root, '.gm'), { recursive: true });
    writeFileSync(join(root, '.gm', 'game.json'), JSON.stringify({ allowAiGeneratedAssets: false }));
    const provenance = JSON.stringify({
      packs: ['kenney-mini-dungeon'],
      assets: [],
      generator: 'gm shot',
      built_at: '2026-11-09T00:00:00.000Z',
    });

    const media = await mediaFlags(root);
    const result = await gm(
      [
        ...args,
        ...(args[0] === 'command'
          ? media
          : [...media.slice(0, -2), '--choice-kind', 'gameplay', '--play-link', 'https://example.test/play/demo']),
        '--option',
        'a=Generated',
        '--option',
        'b=Authored',
        '--provenance',
        `a=${provenance}`,
      ],
      { cwd: root, env: { OGM_ASSETS_ROOT: assets } },
    );

    expect(result.code).toBe(0);
    expect(commandLine(root).payload.options[0]).toMatchObject({ id: 'a', aiGenerated: true });
  });

  it('exits 2 for an unknown media id', async () => {
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=Chunky',
        '--option',
        'b=Flat',
        '--media',
        'a=01JBX2R1A2B3C4D5E6F7G8H9JK',
      ],
      { cwd: workspace() },
    );
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain('unknown chat message id');
  });

  // Gameplay-feel questions (#608) are answered by playing each option in the card, not by following a link.
  it.each(['gameplay', 'rules', 'feel', 'controls'])(
    'requires a published play link for %s decisions',
    async (kind) => {
      const root = workspace();
      const args = [
        'command',
        'request',
        '--question',
        'How does it play?',
        '--choice-kind',
        kind,
        '--option',
        'a=Slow',
        '--option',
        'b=Fast',
        ...previews(root, ['a', 'b']),
        '--playable',
        'a=scenario=test&speed=slow',
        '--playable',
        'b=scenario=test&speed=fast',
        '--json',
      ];
      const missing = await gm(args, { cwd: root });
      expect(missing.code).not.toBe(0);
      expect(missing.err.join('\n')).toContain('ship your recommendation');
      const invalid = await gm([...args, '--play-link', 'https://example.test/not-a-build'], { cwd: root });
      expect(invalid.code).not.toBe(0);
      const accepted = await gm([...args, '--play-link', 'https://example.test/play/demo?scenario=test'], {
        cwd: root,
      });
      expect(accepted.code, accepted.err.join('\n')).toBe(0);
      expect(JSON.parse(accepted.out[0]!).emit_event.payload.context.long_context_markdown).toContain(
        '<!-- gm-play-link:https://example.test/play/demo?scenario=test -->',
      );
    },
  );

  it.each(['rules', 'feel', 'controls'])(
    'accepts a published build for %s without per-option scenarios',
    async (kind) => {
      const root = workspace();
      const result = await gm(
        [
          'command',
          'request',
          '--question',
          'How does it play?',
          '--choice-kind',
          kind,
          '--option',
          'a=First',
          '--option',
          'b=Second',
          ...previews(root, ['a', 'b']),
          '--play-link',
          'https://example.test/play/demo?scenario=test',
          '--json',
        ],
        { cwd: root },
      );
      expect(result.code, result.err.join('\n')).toBe(0);
    },
  );

  // The review-page card gate (#2059) reads this marker to find the round's mock | design | live evidence.
  it('marks a UI round with its parity report and refuses a missing one', async () => {
    const root = workspace();
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const args = [
      'command',
      'request',
      '--question',
      'Which board?',
      ...ids.flatMap((id) => ['--option', `${id}=${id}`]),
      ...previews(root, ids),
      '--json',
    ];
    const missing = await gm([...args, '--parity', 'look/parity/versus-play/parity.json'], { cwd: root });
    expect(missing.code).toBe(2);
    mkdirSync(join(root, 'look', 'parity', 'versus-play'), { recursive: true });
    writeFileSync(join(root, 'look', 'parity', 'versus-play', 'parity.json'), '{}');
    const marked = await gm([...args, '--parity', 'look/parity/versus-play/parity.json'], { cwd: root });
    expect(marked.code, marked.err.join('\n')).toBe(0);
    expect(JSON.parse(marked.out[0]!).emit_event.payload.context.long_context_markdown).toContain(
      `<!-- gm-parity:${join(root, 'look', 'parity', 'versus-play', 'parity.json')} -->`,
    );
  });

  it('writes each option’s playable slice with its seconds, lead-in and branch', async () => {
    const root = workspace();
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which fall speed?',
        ...previews(root, ['slow', 'fast']),
        '--choice-kind',
        'gameplay',
        '--play-link',
        'https://example.test/play/demo?scenario=test',
        '--option',
        'slow=Slow',
        '--option',
        'fast=Fast',
        '--playable',
        'slow=scenario=sandbox&speed=slow',
        '--playable',
        'fast=scenario=sandbox&speed=fast',
        '--seconds',
        'fast=5',
        '--lead-in',
        'slow=one-chain',
        '--branch',
        'feel',
        '--json',
      ],
      { cwd: root },
    );

    expect(result).toMatchObject({ code: 0, err: [] });
    // aiur's own copy of the Command says the options are played, not previews in the chat.
    const printed = JSON.parse(result.out[0]) as { emit_event: { payload: Record<string, unknown> } };
    expect(printed.emit_event.payload.options).toMatchObject([
      { id: 'slow', label: 'Slow', description: 'Play Slow for 8s' },
      { id: 'fast', label: 'Fast', description: 'Play Fast for 5s' },
    ]);
    expect(
      (printed.emit_event.payload.options as { media: unknown[] }[]).every((option) => option.media.length > 0),
    ).toBe(true);
    expect(JSON.stringify(printed.emit_event.payload.context)).toContain('slices of the game');
    // The slices also ride in aiur's own copy, so the Command plays wherever it is read from.
    const context = printed.emit_event.payload.context as { long_context_markdown: string };
    expect([...playablesFromMarker(context.long_context_markdown).keys()]).toEqual(['slow', 'fast']);
    expect(commandLine(root).payload.play_url).toBe('https://example.test/play/demo?scenario=test');
    expect(commandLine(root).payload.options).toEqual([
      {
        id: 'slow',
        label: 'Slow',
        playable: { scenario: 'scenario=sandbox&speed=slow', seconds: 8, lead_in: 'one-chain', branch: 'feel' },
      },
      { id: 'fast', label: 'Fast', playable: { scenario: 'scenario=sandbox&speed=fast', seconds: 5, branch: 'feel' } },
    ]);
  });

  // A Blobs playtest is raised from an aiur workspace or the host (#639), where there is no build job. The Command
  // reaches the game's deck through aiur alone, so its slices must ride in the decision itself.
  // Tickets parked with `gm build park --on blobs/diorama` are released when the Command carrying that key is answered
  // (#680); a key that could not be a GitHub label is refused before the Command is printed.
  it('stamps the decision key that waiting tickets name on the Command', async () => {
    const root = workspace();
    const args = [
      'command',
      'request',
      '--question',
      'Which diorama?',
      ...previews(root, ['a', 'b']),
      '--choice-kind',
      'gameplay',
      '--play-link',
      'https://example.test/play/demo?scenario=test',
      '--option',
      'a=Meadow',
      '--option',
      'b=Table',
      '--playable',
      'a=diorama=meadow',
      '--playable',
      'b=diorama=table',
    ];
    const result = await gm([...args, '--key', 'blobs/diorama', '--json'], { cwd: root });
    expect(result).toMatchObject({ code: 0, err: [] });
    const printed = JSON.parse(result.out[0]) as {
      emit_event: { payload: { context: { long_context_markdown: string } } };
    };
    expect(decisionKeyFromMarker(printed.emit_event.payload.context.long_context_markdown)).toBe('blobs/diorama');

    const refused = await gm([...args, '--key', 'x'.repeat(41), '--json'], { cwd: root });
    expect(refused.code).toBe(2);
    expect(refused.out).toEqual([]);
  });

  it('raises a playable Command without a build job, carrying its slices in the decision', async () => {
    const root = workspace();
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Which fall speed feels right?',
        ...previews(root, ['a', 'b']),
        '--choice-kind',
        'gameplay',
        '--play-link',
        'https://example.test/play/demo?scenario=test',
        '--option',
        'a=Slow',
        '--option',
        'b=Fast',
        '--playable',
        'a=scenario=sandbox&speed=slow',
        '--playable',
        'b=scenario=sandbox&speed=fast',
        '--seconds',
        'a=20',
        '--json',
      ],
      { cwd: root },
    );

    expect(result).toMatchObject({ code: 0, err: [] });
    expect(existsSync(join(root, '.gm', 'outbox', 'command.jsonl'))).toBe(false);
    const printed = JSON.parse(result.out[0]) as {
      emit_event: { payload: { context: { long_context_markdown: string } } };
    };
    expect(Object.fromEntries(playablesFromMarker(printed.emit_event.payload.context.long_context_markdown))).toEqual({
      a: { scenario: 'scenario=sandbox&speed=slow', seconds: 20 },
      b: { scenario: 'scenario=sandbox&speed=fast', seconds: 8 },
    });
  });

  it('lets gm decide raise a titled playable Command without a build job', async () => {
    const root = workspace();
    const result = await gm(
      [
        'decide',
        '--topic',
        'Blobs fall speed',
        '--question',
        'Which fall speed feels right?',
        ...previews(root, ['a', 'b']),
        '--choice-kind',
        'gameplay',
        '--play-link',
        'https://example.test/play/demo?scenario=test',
        '--option',
        'a=Slow',
        '--option',
        'b=Fast',
        '--playable',
        'a=scenario=sandbox&speed=slow',
        '--playable',
        'b=scenario=sandbox&speed=fast',
        '--recommend',
        'a',
        '--reason',
        'Easier to read',
        '--json',
      ],
      { cwd: root, env: noComments(root) },
    );

    expect(result).toMatchObject({ code: 0, err: [] });
    expect(existsSync(join(root, '.gm', 'outbox', 'command.jsonl'))).toBe(false);
    const printed = JSON.parse(result.out[0]) as {
      emit_event: { payload: { context: { short_summary: string; long_context_markdown: string } } };
    };
    expect(printed.emit_event.payload.context.short_summary).toBe('Blobs fall speed');
    expect([...playablesFromMarker(printed.emit_event.payload.context.long_context_markdown).keys()]).toEqual([
      'a',
      'b',
    ]);
  });

  it('exits 2 when the build workspace context names no job, instead of raising a job-less Command', async () => {
    const root = workspace();
    mkdirSync(join(root, '.gm', 'context'), { recursive: true });
    writeFileSync(join(root, '.gm', 'context', 'job.json'), '{}');
    const result = await gm(['command', 'request', '--question', 'Which?', '--option', 'a=A', '--option', 'b=B'], {
      cwd: root,
    });
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain('has no job_id');
  });

  it('exits 2 for chat media without a build job', async () => {
    const result = await gm(
      ['command', 'request', '--question', 'Which?', '--option', 'a=A', '--option', 'b=B', '--media', 'a=m_1'],
      { cwd: workspace() },
    );
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain('--media needs a build job');
  });

  it.each([
    { name: 'a URL scenario', extra: ['--playable', 'a=next=https://example.test/'], error: 'playable "a" is invalid' },
    { name: 'a host parameter', extra: ['--playable', 'a=build=published'], error: 'playable "a" is invalid' },
    { name: 'seconds without a playable', extra: ['--seconds', 'a=5'], error: 'has no --playable' },
    { name: 'a link in a label', extra: ['--option', 'c=See https://example.test/c'], error: 'must not contain links' },
    { name: 'a www link in a label', extra: ['--option', 'c=See www.example.test'], error: 'must not contain links' },
    { name: 'too few seconds', extra: ['--playable', 'a=speed=slow', '--seconds', 'a=1'], error: 'is invalid' },
    { name: 'too many seconds', extra: ['--playable', 'a=speed=slow', '--seconds', 'a=31'], error: 'is invalid' },
    { name: 'an unknown option', extra: ['--playable', 'z=speed=slow'], error: 'does not exist' },
    {
      name: 'a second playable',
      extra: ['--playable', 'a=speed=1', '--playable', 'a=speed=2'],
      error: 'more than one',
    },
  ])('exits 2 for $name', async ({ extra, error }) => {
    const root = workspace();
    const media = await mediaFlags(root);
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which?',
        '--option',
        'a=A',
        '--option',
        'b=B',
        ...media,
        ...extra,
      ],
      { cwd: root },
    );
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain(error);
  });

  it.each([
    { name: 'longer than one short line', question: 'x'.repeat(121), error: 'one line' },
    { name: 'over two lines', question: 'Which speed?\nMore context', error: 'one line' },
    { name: 'with a link', question: 'Which? https://example.test/play', error: 'must not contain links' },
  ])('exits 2 for a question $name', async ({ question, error }) => {
    const root = workspace();
    const media = await mediaFlags(root);
    const result = await gm(
      ['command', 'request', '--job', JOB_ID, '--question', question, '--option', 'a=A', '--option', 'b=B', ...media],
      { cwd: root },
    );
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain(error);
  });

  it('exits 2 when fewer than two options are provided', async () => {
    const result = await gm(
      ['command', 'request', '--job', JOB_ID, '--question', 'Which look?', '--option', 'a=Chunky'],
      { cwd: workspace() },
    );
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain('2-12 options');
  });

  it('accepts eight media options in one Command', async () => {
    const root = workspace();
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        ...ids.flatMap((id) => ['--option', `${id}=${id}`]),
        ...(await mediaFlags(root, ids)),
        '--json',
      ],
      { cwd: root },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(commandLine(root).payload.options).toHaveLength(8);
    const printed = JSON.parse(result.out[0]!) as {
      emit_event: { payload: { options: { media: { locator: string; mime_type: string }[] }[] } };
    };
    expect(printed.emit_event.payload.options).toHaveLength(8);
    for (const option of printed.emit_event.payload.options) {
      expect(option.media[0]?.mime_type).toBe('image/png');
      expect(existsSync(option.media[0]!.locator)).toBe(true);
      expect(option.media[0]!.locator).toContain('/review/71/');
    }
  });

  it('requires real previews for media picks even when all eight choices are playable', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Which look?',
        ...ids.flatMap((id) => ['--option', `${id}=${id}`, '--playable', `${id}=look=${id}`]),
      ],
      { cwd: workspace() },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('attachment for every option');
  });

  it('does not allow ordinary image choices to be classified as gameplay', async () => {
    const root = workspace();
    const flags = await mediaFlags(root, ['a', 'b']);
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        '--option',
        'a=First',
        '--option',
        'b=Second',
        ...flags.slice(0, -2),
        '--choice-kind',
        'gameplay',
        '--play-link',
        'https://example.test/play/demo?scenario=test',
      ],
      { cwd: root },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('playable slice for every option');
  });

  it('allows the three review verdicts when they share one preview', async () => {
    const root = workspace();
    const preview = join(root, 'review.png');
    writeFileSync(
      preview,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const ids = ['approved', 'needs_work', 'kill'];
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Keep this?',
        '--choice-kind',
        'verdict',
        ...ids.flatMap((id) => ['--option', `${id}=${id}`, '--preview', `${id}=${preview}`]),
        '--json',
      ],
      { cwd: root },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!).emit_event.payload.options).toHaveLength(3);
  });

  it('does not stage previews for a rejected media pick', async () => {
    const root = workspace();
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Which look?',
        ...['a', 'b', 'c'].flatMap((id) => ['--option', `${id}=${id}`]),
        ...previews(root, ['a', 'b', 'c']),
      ],
      { cwd: root },
    );
    expect(result.code).toBe(2);
    expect(existsSync(join(root, 'review'))).toBe(false);
  });

  it('preflights every preview before staging any of them', async () => {
    const root = workspace();
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const flags = previews(root, ids);
    const large = join(root, 'large.png');
    writeFileSync(large, readFileSync(join(root, 'playable-preview.png')));
    truncateSync(large, 26 * 1024 * 1024);
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Which look?',
        ...[...ids, 'h'].flatMap((id) => ['--option', `${id}=${id}`]),
        ...flags,
        '--preview',
        `h=${large}`,
      ],
      { cwd: root },
    );
    expect(result.code).not.toBe(0);
    expect(existsSync(join(root, 'review'))).toBe(false);
  });

  it.skipIf(typeof process.getuid === 'function' && process.getuid() === 0)(
    'does not stage earlier previews when a chat attachment is unreadable',
    async () => {
      const root = workspace();
      const image = join(root, 'chat.png');
      writeFileSync(image, 'chat image');
      const posted = await gm(['chat', 'post', '--job', JOB_ID, '--text', 'preview', '--image', image], { cwd: root });
      const line = JSON.parse(readFileSync(join(root, '.gm', 'outbox', 'chat.jsonl'), 'utf8').trim()) as {
        payload: { file: string };
      };
      const file = join(root, line.payload.file);
      chmodSync(file, 0);
      try {
        const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
        const result = await gm(
          [
            'command',
            'request',
            '--job',
            JOB_ID,
            '--question',
            'Which look?',
            ...[...ids, 'h'].flatMap((id) => ['--option', `${id}=${id}`]),
            ...previews(root, ids),
            '--media',
            `h=${posted.out[0]}`,
          ],
          { cwd: root },
        );
        expect(result.code).not.toBe(0);
        expect(result.err.join('\n')).toContain('review media cannot be read');
        expect(existsSync(join(root, 'review'))).toBe(false);
      } finally {
        chmodSync(file, 0o600);
      }
    },
    120_000,
  );

  it('does not create a ticket directory through an external review symlink', async () => {
    const root = workspace();
    const outside = tempDir('gm-review-outside-');
    symlinkSync(outside, join(root, 'review'));
    const result = await gm(
      [
        'command',
        'request',
        '--question',
        'Keep this?',
        '--choice-kind',
        'confirmation',
        '--option',
        'yes=Yes',
        '--option',
        'no=No',
        ...previews(root, ['yes', 'no']),
      ],
      { cwd: root },
    );
    expect(result.code).not.toBe(0);
    expect(existsSync(join(outside, '71'))).toBe(false);
  });

  it('caps a mockup round at three options while other image picks still need about ten (#2258)', async () => {
    const root = workspace();
    const ids = ['a', 'b', 'c', 'd'];
    const flags = [...ids.flatMap((id) => ['--option', `${id}=${id}`]), ...(await mediaFlags(root, ids))];
    const base = ['command', 'request', '--job', JOB_ID, '--question', 'Which look?'];
    // Kevin 2026-12-09: ten mockups wasted tokens, so a mock round may offer no more than three.
    const four = await gm([...base, '--phase', 'mock', ...flags], { cwd: root });
    expect(four.code).toBe(2);
    expect(four.err.join('\n')).toContain('at most 3 options');
    expect(existsSync(join(root, '.gm', 'outbox', 'command.jsonl'))).toBe(false);
    // Three mockups is a complete round, not "too few".
    const three = await gm([...base, '--phase', 'mock', ...flags.slice(0, 3 * 2), ...flags.slice(4 * 2, 7 * 2)], {
      cwd: root,
    });
    expect(three.code, three.err.join('\n')).toBe(0);
    // A later step's image pick keeps the review-option-count floor.
    const prototype = await gm(
      [...base, '--phase', 'prototype', ...flags.slice(0, 3 * 2), ...flags.slice(4 * 2, 7 * 2)],
      { cwd: root },
    );
    expect(prototype.code).toBe(2);
    expect(prototype.err.join('\n')).toContain('at least eight options');
    expect((await gm([...base, '--phase', 'sketch', ...flags], { cwd: root })).err.join('\n')).toContain(
      'invalid --phase sketch',
    );
  });

  it('refuses three distinct attachments before writing a Command', async () => {
    const root = workspace();
    const ids = ['a', 'b', 'c'];
    const result = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        ...ids.flatMap((id) => ['--option', `${id}=${id}`]),
        ...(await mediaFlags(root, ids)),
      ],
      { cwd: root },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('at least eight options');
    expect(existsSync(join(root, '.gm', 'outbox', 'command.jsonl'))).toBe(false);

    const sharedImage = join(root, 'shared.png');
    writeFileSync(sharedImage, 'same preview');
    const first = await gm(['chat', 'post', '--job', JOB_ID, '--text', 'preview', '--image', sharedImage], {
      cwd: root,
    });
    const second = await gm(['chat', 'post', '--job', JOB_ID, '--text', 'preview again', '--image', sharedImage], {
      cwd: root,
    });
    const sharedPick = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Which look?',
        ...ids.flatMap((id) => ['--option', `${id}=${id}`, '--media', `${id}=${first.out[0]}`]),
      ],
      { cwd: root },
    );
    expect(sharedPick.code).toBe(2);
    expect(sharedPick.err.join('\n')).toContain('at least eight options');
    const confirmation = await gm(
      [
        'command',
        'request',
        '--job',
        JOB_ID,
        '--question',
        'Approve this look?',
        '--choice-kind',
        'confirmation',
        '--option',
        'yes=Yes',
        '--option',
        'no=No',
        '--media',
        `yes=${first.out[0]}`,
        '--media',
        `no=${second.out[0]}`,
      ],
      { cwd: root },
    );
    expect(confirmation.code, confirmation.err.join('\n')).toBe(0);
  });
});

describe('gm command wait', () => {
  it('prints the selected option from an answered inbox file', async () => {
    const root = workspace();
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(
      join(inbox, 'cp_demo.json'),
      JSON.stringify({
        command_id: 'cp_demo',
        decision_id: 'decision_demo',
        option_id: 'b',
        status: 'answered',
        at: new Date().toISOString(),
      }),
    );

    expect(await gm(['command', 'wait', 'cp_demo', '--timeout', '1'], { cwd: root })).toEqual({
      code: 0,
      out: ['b'],
      err: [],
    });
  });

  it.each([
    { answer: 'None of these options was picked.\nDisliked Iron: Too cold', out: undefined },
    { answer: undefined, out: 'Answered without picking one option; read the answer on the decision.' },
  ])('stops waiting for an answer that picked no option: $answer', async ({ answer, out }) => {
    const root = workspace();
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, 'cp_none.json'), JSON.stringify({ status: 'answered', answer }));
    expect(await gm(['command', 'wait', 'cp_none', '--timeout', '1'], { cwd: root })).toEqual({
      code: 0,
      out: [answer ?? out],
      err: [],
    });
  });

  it('exits 3 after the timeout', async () => {
    const result = await gm(['command', 'wait', 'cp_missing', '--timeout', '1'], { cwd: workspace() });
    expect(result.code).toBe(3);
    expect(result.err).toEqual(['no answer after 1 s; make sure the emit_event call was made']);
  });

  it('exits 4 when the command is moot', async () => {
    const root = workspace();
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, 'decision_demo.json'), JSON.stringify({ status: 'moot' }));
    expect(await gm(['command', 'wait', 'decision_demo', '--timeout', '1'], { cwd: root })).toEqual({
      code: 4,
      out: [],
      err: ['command is moot'],
    });
  });

  it('exits 1 instead of waiting when the inbox path cannot be read', async () => {
    const root = workspace();
    const unreadable = join(root, '.gm', 'inbox', 'commands', 'cp_unreadable.json');
    mkdirSync(unreadable, { recursive: true });

    const result = await gm(['command', 'wait', 'cp_unreadable', '--timeout', '1'], { cwd: root });

    expect(result.code).toBe(1);
    expect(result.err[0]).toContain(`cannot read ${unreadable}`);
  });
});
