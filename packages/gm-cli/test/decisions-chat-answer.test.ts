import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const JOB_ID = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'goblin-cellar', 'decisions.json');
const SOURCE = 'https://github.com/its-everdred/open-games/issues/1131#issuecomment-1';
const QUOTE = 'three seconds is good, keep the damage cap';

function goblinCellar(): { game: string; file: string } {
  const root = tempDir('gm-chat-answer-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, '.gm', 'context'), { recursive: true });
  writeFileSync(join(root, '.gm', 'context', 'ticket'), '1131');
  const game = join(root, 'games', 'goblin-cellar');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}\n');
  const file = join(root, 'docs', 'goblin-cellar', 'decisions.json');
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(FIXTURE, file);
  return { game, file };
}

function entry(file: string, id: string): Record<string, unknown> {
  return (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>[]).find((item) => item.id === id)!;
}

/*
 * Kevin, 2026-12-07 (#2151): an answer given in a game chat, a ticket conversation or a voice session stayed in that
 * transcript, so a later worker never saw it in decisions.json and asked again. A chat answer is recorded with his
 * words and where he said them, and the #2134 check then refuses a Command on the same decision.
 */
describe('gm decisions answer with a chat quote', { timeout: 60_000 }, () => {
  it('records a chat answer to a never-raised decision with quote, source and time', async () => {
    const { game, file } = goblinCellar();
    const result = await gm(
      [
        'decisions',
        'answer',
        'combat-fire-duration',
        'Three seconds',
        '--quote',
        QUOTE,
        '--source',
        SOURCE,
        '--at',
        '2026-12-07T10:00:00Z',
      ],
      { cwd: game },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(entry(file, 'combat-fire-duration')).toMatchObject({
      status: 'answered',
      answer: `Three seconds: ${QUOTE}`,
      answer_source: SOURCE,
      answered_at: '2026-12-07T10:00:00Z',
    });
  });

  it('then refuses a later Command on the same decision, quoting the chat answer', async () => {
    const { game } = goblinCellar();
    await gm(['decisions', 'answer', 'combat-fire-duration', '--quote', QUOTE, '--source', SOURCE], { cwd: game });
    const image = join(game, 'preview.png');
    writeFileSync(image, 'preview');
    const media = (await gm(['chat', 'post', '--job', JOB_ID, '--text', 'preview', '--image', image], { cwd: game }))
      .out[0]!;
    const result = await gm(
      [
        'decide',
        '--job',
        JOB_ID,
        '--decision',
        'combat-fire-duration',
        '--topic',
        'Fire patch',
        '--question',
        'Fire length?',
        '--choice-kind',
        'confirmation',
        '--option',
        'three=Three seconds',
        '--media',
        `three=${media}`,
        '--option',
        'two=Two seconds',
        '--media',
        `two=${media}`,
        '--recommend',
        'three',
        '--reason',
        'Shapes movement',
        '--json',
      ],
      { cwd: game },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain(QUOTE);
    expect(result.err.join('\n')).toContain(SOURCE);
    expect(existsSync(join(game, 'design', 'decisions.json'))).toBe(false);
  });

  it('never records an answer without the creator words and where they were said', async () => {
    const { game, file } = goblinCellar();
    const noSource = await gm(['decisions', 'answer', 'combat-fire-duration', '--quote', QUOTE], { cwd: game });
    expect(noSource.code).toBe(2);
    expect(noSource.err.join('\n')).toContain('needs both --quote and --source');
    const noQuote = await gm(['decisions', 'answer', 'combat-fire-duration', '--source', SOURCE], { cwd: game });
    expect(noQuote.code).toBe(2);
    expect(noQuote.err.join('\n')).toContain('needs both --quote and --source');
    expect(entry(file, 'combat-fire-duration').status).toBe('open');
  });

  it('refuses a source that is not a link, a host-local or shorthand time, and a note beside the quote', async () => {
    const { game, file } = goblinCellar();
    const answer = (...extra: string[]) =>
      gm(['decisions', 'answer', 'combat-fire-duration', '--quote', QUOTE, ...extra], { cwd: game });
    const notLink = await answer('--source', 'kevin said so');
    expect(notLink.err.join('\n')).toContain('--source must be a link');
    for (const at of ['2026-12-07T10:00', '2026-12-07T10:00Z', '1', 'Dec 7 2026']) {
      const loose = await answer('--source', SOURCE, '--at', at);
      expect(loose.err.join('\n')).toContain('--at must be an ISO date');
    }
    const both = await answer('--source', SOURCE, '--note', 'likes it');
    expect(both.err.join('\n')).toContain('--note and --quote both carry the answer');
    expect(entry(file, 'combat-fire-duration').status).toBe('open');
  });

  it('refuses to overwrite an answered decision from chat', async () => {
    const { game, file } = goblinCellar();
    const result = await gm(
      ['decisions', 'answer', 'audio-darker-dungeon-review', '--quote', 'something else', '--source', SOURCE],
      { cwd: game },
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('already answered');
    expect(entry(file, 'audio-darker-dungeon-review').answer).toContain('Cluster B');
  });
});
