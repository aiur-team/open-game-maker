import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
// Goblin Cellar's inventory as on open-games main: Kevin picked Cluster B and Silencia for the dungeon music on 12-02,
// and a music-library round asked him again on 12-06 (#2134).
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'goblin-cellar', 'decisions.json');

/** An Open-Games-shaped workspace: the game in games/goblin-cellar, its inventory in docs/goblin-cellar. */
function goblinCellar(): string {
  const root = tempDir('gm-decide-answered-');
  fakeGh(root, []);
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, '.gm', 'context'), { recursive: true });
  writeFileSync(join(root, '.gm', 'context', 'ticket'), '1772');
  const game = join(root, 'games', 'goblin-cellar');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}\n');
  mkdirSync(join(root, 'docs', 'goblin-cellar'), { recursive: true });
  copyFileSync(FIXTURE, join(root, 'docs', 'goblin-cellar', 'decisions.json'));
  return game;
}

/** The workspace root of a goblinCellar() game. */
const rootOf = (game: string) => join(game, '..', '..');

/**
 * A `gh` on PATH that answers the ticket's comment read with `comments` (as the real `--jq` filter prints them), or
 * fails when `comments` is null, so no test reads GitHub.
 */
function fakeGh(root: string, comments: object[] | null): void {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'comments.json'), JSON.stringify(comments));
  writeFileSync(
    join(bin, 'gh.cjs'),
    `const comments = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(bin, 'comments.json'))}, 'utf8'));
const [cmd, , path] = process.argv.slice(2);
if (cmd !== 'api' || comments === null || !/issues\\/1772\\/comments/.test(path)) (process.stderr.write('HTTP 502'), process.exit(1));
for (const c of comments) process.stdout.write(JSON.stringify(c) + '\\n');
`,
  );
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec node "${join(bin, 'gh.cjs')}" "$@"\n`);
  chmodSync(join(bin, 'gh'), 0o755);
}

const ghEnv = (game: string) => ({ PATH: `${join(rootOf(game), 'bin')}:${process.env.PATH}` });

async function decide(game: string, topic: string, question: string, extra: string[] = []) {
  const image = join(game, 'preview.png');
  writeFileSync(image, 'preview');
  const post = await gm(['chat', 'post', '--job', JOB_ID, '--text', 'preview', '--image', image], {
    cwd: game,
    env: ghEnv(game),
  });
  const media = post.out[0]!;
  return gm(
    [
      'decide',
      '--job',
      JOB_ID,
      '--topic',
      topic,
      '--question',
      question,
      '--choice-kind',
      'confirmation',
      '--option',
      'keep=Keep',
      '--media',
      `keep=${media}`,
      '--option',
      'swap=Swap',
      '--media',
      `swap=${media}`,
      '--recommend',
      'keep',
      '--reason',
      'Already in the game',
      ...extra,
      '--json',
    ],
    { cwd: game, env: ghEnv(game) },
  );
}

/** Add entries to the game's inventory, e.g. a later open entry or a hand-edited answer. */
function addEntries(game: string, entries: object[]): void {
  const file = join(game, '..', '..', 'docs', 'goblin-cellar', 'decisions.json');
  const inventory = JSON.parse(readFileSync(file, 'utf8')) as object[];
  writeFileSync(file, JSON.stringify([...inventory, ...entries], null, 2));
}

function asked(game: string): boolean {
  return existsSync(join(game, 'design', 'decisions.json'));
}

/* The first test imports the whole CLI in process; a busy host has taken over 20 s for that alone. */
describe('gm decide against answered decisions', { timeout: 60_000 }, () => {
  it('refuses a Command whose decision id Kevin already answered, quoting his answer', async () => {
    const game = goblinCellar();
    const result = await decide(game, 'Cellar background music', 'Which cellar music do you like?', [
      '--decision',
      'audio-darker-dungeon-review',
    ]);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('audio-darker-dungeon-review');
    expect(result.err.join('\n')).toContain('Cluster B for earlier floors; Silencia for the final floor');
    expect(result.err.join('\n')).toContain('--revisit');
    expect(asked(game)).toBe(false);
  });

  it('refuses an answer recorded only in the root file when the game has its own inventory (#2194)', async () => {
    const game = goblinCellar();
    mkdirSync(join(game, 'docs'), { recursive: true });
    writeFileSync(join(game, 'docs', 'decisions.json'), '[]\n');
    const result = await decide(game, 'Dungeon music', 'Which darker dungeon tracks do you like?');
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('docs/goblin-cellar/decisions.json');
    expect(asked(game)).toBe(false);
  });

  it('refuses the answered question asked again without an id', async () => {
    const game = goblinCellar();
    const result = await decide(game, 'Dungeon music', 'Which darker dungeon tracks do you like?');
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('already answered');
    expect(asked(game)).toBe(false);
  });

  it('asks again when the creator ticked Re-review', async () => {
    const game = goblinCellar();
    const result = await decide(game, 'Dungeon music', 'Which darker dungeon tracks do you like?', ['--revisit']);
    expect(result.code).toBe(0);
    expect(asked(game)).toBe(true);
  });

  it('asks a new question under an answered topic but names the kept pick', async () => {
    const game = goblinCellar();
    const result = await decide(game, 'audio choice', 'Which boss music do you like?');
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('audio-darker-dungeon-review');
    expect(asked(game)).toBe(true);
  });

  it('asks an open decision freely', async () => {
    const game = goblinCellar();
    const result = await decide(game, 'Fire patch length', 'How long should the fire last?', [
      '--decision',
      'combat-fire-duration',
    ]);
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).not.toContain('answered');
  });

  it('still refuses an answered entry that fails the inventory schema', async () => {
    const game = goblinCellar();
    addEntries(game, [
      { id: 'audio-boss-music', area: 'audio', question: 'Which boss music?', status: 'answered', answer: 'Kismet' },
    ]);
    const result = await decide(game, 'Boss fight music', 'Which boss music?');
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('audio-boss-music');
    expect(asked(game)).toBe(false);
  });

  it('gm decisions raise refuses an answered inventory id', async () => {
    const game = goblinCellar();
    const result = await gm(['decisions', 'raise', 'audio-darker-dungeon-review'], { cwd: game, env: ghEnv(game) });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('already answered (2026-12-02)');
  });

  it('gm decisions raise refuses an open entry repeating an answered question before posting media', async () => {
    const game = goblinCellar();
    addEntries(game, [
      {
        id: 'audio-cellar-music',
        area: 'audio',
        question: 'Which darker dungeon tracks do you like?',
        why: 'Music library search',
        options: [
          { label: 'Cluster B', media: 'missing/cluster-b.mp3' },
          { label: 'Theme 08', media: 'missing/theme-08.mp3' },
        ],
        recommendation: 'Cluster B: already in the game',
        sources: ['ticket #1772'],
        ticket: 1772,
        status: 'open',
        answer: null,
        answered_at: null,
      },
    ]);
    const result = await gm(['decisions', 'raise', 'audio-cellar-music'], { cwd: game, env: ghEnv(game) });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('audio-darker-dungeon-review');
    expect(existsSync(join(game, '..', '..', '.gm', 'outbox'))).toBe(false);
  });
  /* #2152: Kevin's picks also live outside the inventory: answers in the app and picks the relay posts on the ticket. */
  const COMMAND = 'cp_01JBX2R1A2B3C4D5E6F7G8H9JK';

  /** An earlier Command in the game's ledger that Kevin answered in the app with option `b`. */
  function answeredInApp(game: string): void {
    mkdirSync(join(game, 'design'), { recursive: true });
    writeFileSync(
      join(game, 'design', 'decisions.json'),
      JSON.stringify({
        schemaVersion: 1,
        decisions: [
          {
            command: COMMAND,
            topic: 'Cellar door look',
            question: 'Which cellar door do you like?',
            options: ['a', 'b'],
            recommend: 'a',
            at: '2026-12-03T10:00:00Z',
          },
        ],
      }),
    );
    const inbox = join(rootOf(game), '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(
      join(inbox, `${COMMAND}.json`),
      JSON.stringify({
        command_id: COMMAND,
        decision_id: COMMAND,
        option_id: 'b',
        status: 'answered',
        at: '2026-12-03T11:00:00Z',
      }),
    );
  }

  /** The relay's record of a review-page pick on ticket #1772, as aiur posts it. */
  const relayed = (association = 'OWNER') => ({
    body: [
      '## Answered decision',
      '',
      '<!-- aiur-decision-answer:act_941ba60df39b9f50c184 -->',
      '',
      '**Question:** Which torch flicker do you like?',
      '',
      '**Answer:** slow: Slow flicker',
      '',
      '**Answered by:** operator_relayed (nuc-ogm-executor)',
      '',
      '**Answered at:** 2026-12-04T09:00:00Z',
    ].join('\n'),
    createdAt: '2026-12-04T09:00:01Z',
    association,
    url: 'https://github.com/its-everdred/open-games/issues/1772#issuecomment-1',
  });

  it('refuses a question Kevin answered in the app, under any topic, naming the answer and its source', async () => {
    const game = goblinCellar();
    answeredInApp(game);
    const result = await decide(game, 'Door art pass', 'Which cellar door do you like?');
    expect(result.code).toBe(2);
    const err = result.err.join('\n');
    expect(err).toContain('already answered (2026-12-03T11:00:00Z): b');
    expect(err).toContain(`.gm/inbox/commands/${COMMAND}.json`);
    expect(asked(game)).toBe(true);
    expect(JSON.parse(readFileSync(join(game, 'design', 'decisions.json'), 'utf8')).decisions).toHaveLength(1);
  });

  it('asks an in-app answered question again when the creator ticked Re-review', async () => {
    const game = goblinCellar();
    answeredInApp(game);
    const result = await decide(game, 'Door art pass', 'Which cellar door do you like?', ['--revisit']);
    expect(result.code).toBe(0);
    expect(JSON.parse(readFileSync(join(game, 'design', 'decisions.json'), 'utf8')).decisions).toHaveLength(2);
  });

  it('refuses a question whose pick the relay recorded on the ticket, linking the comment', async () => {
    const game = goblinCellar();
    fakeGh(rootOf(game), [relayed()]);
    const result = await decide(game, 'Torch light feel', 'Which torch flicker do you like?');
    expect(result.code).toBe(2);
    const err = result.err.join('\n');
    expect(err).toContain('act_941ba60df39b9f50c184');
    expect(err).toContain('already answered (2026-12-04T09:00:00Z): slow: Slow flicker');
    expect(err).toContain('https://github.com/its-everdred/open-games/issues/1772#issuecomment-1');
    expect(asked(game)).toBe(false);
  });

  it('asks a relayed question again when the creator ticked Re-review', async () => {
    const game = goblinCellar();
    fakeGh(rootOf(game), [relayed()]);
    const result = await decide(game, 'Torch light feel', 'Which torch flicker do you like?', ['--revisit']);
    expect(result.code).toBe(0);
    expect(asked(game)).toBe(true);
  });

  it('ignores an "Answered decision" comment from someone outside the repository', async () => {
    const game = goblinCellar();
    fakeGh(rootOf(game), [relayed('NONE')]);
    const result = await decide(game, 'Torch light feel', 'Which torch flicker do you like?');
    expect(result.code).toBe(0);
  });

  it('warns, and still asks, when the ticket comments cannot be read', async () => {
    const game = goblinCellar();
    fakeGh(rootOf(game), null);
    const result = await decide(game, 'Torch light feel', 'Which torch flicker do you like?');
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('relayed answers on #1772 were not checked');
  });

  it('gm decisions raise refuses an open entry whose question the relay already answered, before posting media', async () => {
    const game = goblinCellar();
    fakeGh(rootOf(game), [relayed()]);
    addEntries(game, [
      {
        id: 'light-torch-flicker',
        area: 'lighting',
        question: 'Which torch flicker do you like?',
        why: 'Torch pass',
        options: [
          { label: 'Slow flicker', media: 'missing/slow.png' },
          { label: 'Fast flicker', media: 'missing/fast.png' },
        ],
        recommendation: 'Slow flicker: calmer',
        sources: ['ticket #1772'],
        ticket: 1772,
        status: 'open',
        answer: null,
        answered_at: null,
      },
    ]);
    const result = await gm(['decisions', 'raise', 'light-torch-flicker'], { cwd: game, env: ghEnv(game) });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('issuecomment-1');
    expect(existsSync(join(rootOf(game), '.gm', 'outbox'))).toBe(false);
  });
});
