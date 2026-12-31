import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AgentOutboxLine, CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

function workspace(): string {
  const root = tempDir('gm-ask-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

function ask(root: string, extra: string[] = [], options = ['one=One', 'three=Three']) {
  return gm(
    [
      'ask',
      '--topic',
      'Lives per run',
      '--question',
      'How many lives does the hero get?',
      ...options.flatMap((option) => ['--option', option]),
      '--recommend',
      'three',
      '--reason',
      'Levels are long',
      ...extra,
      '--json',
    ],
    { cwd: root },
  );
}

describe('gm ask', () => {
  // The server queues a Command for a voice session only when it carries both markers (#612): without the text-only
  // marker it would show in the deck as a words-only option set, which the creator must never see.
  it('marks the question for the creator and as text-only, and records it', async () => {
    const root = workspace();
    const result = await ask(root);
    expect(result.code).toBe(0);
    const { id, emit_event } = JSON.parse(result.out[0]!) as {
      id: string;
      emit_event: {
        payload: { context: { short_summary: string; long_context_markdown: string }; options: unknown[] };
      };
    };
    const context = emit_event.payload.context;
    expect(context.long_context_markdown).toContain(CREATOR_AUDIENCE_MARKER);
    expect(context.long_context_markdown).toContain(CREATOR_TEXT_ONLY_MARKER);
    // No command marker: the Command is mirrored as a plain decision, not matched to an outbox row.
    expect(context.long_context_markdown).not.toContain('gm-command:');
    expect(context.short_summary).toBe('Lives per run');
    expect(emit_event.payload.options).toHaveLength(2);
    const record = JSON.parse(readFileSync(join(root, 'design', 'decisions.json'), 'utf8')) as {
      decisions: Array<{ command: string; topic: string }>;
    };
    expect(record.decisions).toEqual([expect.objectContaining({ command: id, topic: 'Lives per run' })]);
  });
});

describe('gm ask in a build job', () => {
  // Where no Aiur link answers the job, the app keeps the question (#4919), so a build job writes it to the outbox too.
  it('writes the question to the job outbox, text-only, and says when there is no job', async () => {
    const root = workspace();
    const plain = await ask(root, [], ['one=One', 'three=Three']);
    expect(existsSync(join(root, '.gm', 'outbox', 'command.jsonl'))).toBe(false);
    expect(JSON.parse(plain.out[0]!)).not.toHaveProperty('job_id');

    const job = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
    mkdirSync(join(root, '.gm', 'context'), { recursive: true });
    writeFileSync(join(root, '.gm', 'context', 'job.json'), JSON.stringify({ job_id: job }));
    const result = await ask(root, ['--revisit', '--store-wait', '0']);
    expect(result.code).toBe(0);
    const { id } = JSON.parse(result.out[0]!) as { id: string };
    const lines = readFileSync(join(root, '.gm', 'outbox', 'command.jsonl'), 'utf8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(1);
    expect(AgentOutboxLine.parse(JSON.parse(lines[0]!))).toMatchObject({
      job_id: job,
      type: 'command.request',
      payload: {
        command_id: id,
        question: 'How many lives does the hero get?',
        options: [
          { id: 'one', label: 'One' },
          { id: 'three', label: 'Three' },
        ],
        recommend: 'three',
        topic: 'Lives per run',
        blocking: true,
        text_only: true,
      },
    });
  });

  it('refuses a question already asked unless the creator reopened it', async () => {
    const root = workspace();
    expect((await ask(root)).code).toBe(0);
    const again = await ask(root);
    expect(again.code).not.toBe(0);
    expect(again.err.join('\n')).toContain('already asked');
    expect((await ask(root, ['--revisit'])).code).toBe(0);
  });

  it('refuses a recommendation that is not an option and a set the voice agent cannot read out', async () => {
    const root = workspace();
    const unknown = await gm(
      [
        'ask',
        '--topic',
        'Lives per run',
        '--question',
        'How many?',
        '--option',
        'a=A',
        '--option',
        'b=B',
        '--recommend',
        'c',
        '--reason',
        'r',
      ],
      { cwd: root },
    );
    expect(unknown.code).not.toBe(0);
    const six = await ask(root, [], ['a=A', 'b=B', 'c=C', 'd=D', 'e=E', 'three=Three']);
    expect(six.code).not.toBe(0);
  });

  // The server answers in the inbox (#4919): stored, or refused with why. Silence means nothing read the outbox.
  it('says when the app refused the question or never stored it', async () => {
    const root = workspace();
    mkdirSync(join(root, '.gm', 'context'), { recursive: true });
    writeFileSync(
      join(root, '.gm', 'context', 'job.json'),
      JSON.stringify({ job_id: 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f' }),
    );
    const silent = await ask(root, ['--store-wait', '1']);
    expect(silent.code).toBe(0);
    expect(JSON.parse(silent.out[0]!)).toMatchObject({ stored: false });
    expect(silent.err.join(' ')).toContain('has not stored question');

    const outbox = join(root, '.gm', 'outbox', 'command.jsonl');
    const asking = ask(root, ['--revisit', '--store-wait', '5']);
    const server = setInterval(() => {
      const last = readFileSync(outbox, 'utf8').trim().split('\n').at(-1)!;
      const id = (JSON.parse(last) as { payload: { command_id: string } }).payload.command_id;
      mkdirSync(join(root, '.gm', 'inbox', 'commands'), { recursive: true });
      writeFileSync(
        join(root, '.gm', 'inbox', 'commands', `${id}.json`),
        JSON.stringify({ command_id: id, status: 'refused', reason: 'The app did not store this question: no.' }),
      );
    }, 100);
    const refused = await asking.finally(() => clearInterval(server));
    expect(refused).toMatchObject({ code: 1, err: ['The app did not store this question: no.'] });
  }, 15_000);
});
