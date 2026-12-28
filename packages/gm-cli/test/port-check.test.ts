import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ALWAYS, checkPort, portWarnings, VERTICALS } from '../src/port-check.js';
import { gm, tempDir } from './helpers.js';

type Json = Record<string, unknown>;

const done = { state: 'done', owner: 'agent-1', evidence: ['#12'] };
const verticals = (): Record<string, Json> => Object.fromEntries(VERTICALS.map((id) => [id, { ...done }]));
const record = (changes: Json = {}): Json => ({
  schemaVersion: 1,
  stage: 'verticals',
  plan: 'docs/port-plan.md',
  units: [
    { id: 'view', files: ['port/screen.lua'], ...done },
    { id: 'input', files: ['port/keys.lua'], ...done },
  ],
  playable: ['#10'],
  verticals: verticals(),
  closing: [],
  decisions: [],
  ...changes,
});

function port(value: unknown, at = ''): string {
  const root = tempDir('gm-port-');
  const dir = join(root, at);
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'gm.manifest.json'), '{}');
  writeFileSync(join(dir, 'docs/port-plan.md'), '# Port plan\n');
  if (value !== undefined) writeFileSync(join(dir, 'port.json'), JSON.stringify(value));
  return root;
}
const problems = (changes: Json) => checkPort(port(record(changes))).problems;

describe('gm check port', () => {
  it('passes when every vertical is done or skipped with a reason', () => {
    const skipped = {
      ...verticals(),
      online: { state: 'skipped', reason: 'One player explores alone; nothing to share.' },
    };
    expect(problems({ verticals: skipped })).toEqual([]);
  });

  /* The faults of our imports were found by the creator because nobody said that a vertical had not been looked at. */
  it.each([
    ['missing', undefined, /^online: not in the record/u],
    ['not started', { state: 'todo' }, /^online: todo/u],
    ['under way', { state: 'doing', owner: 'agent-1' }, /^online: doing/u],
    ['skipped in silence', { state: 'skipped' }, /^online: skipped without a reason/u],
    ['skipped with a blank reason', { state: 'skipped', reason: '  ' }, /^online: skipped without a reason/u],
    ['done on somebody’s word', { state: 'done', owner: 'agent-1' }, /^online: done without evidence/u],
    ['done by nobody', { state: 'done', evidence: ['#12'] }, /^online: done without an owner/u],
    ['done with a file that is not there', { ...done, evidence: ['docs/none.md'] }, /^online: docs\/none\.md is no/u],
    ['done with its own record', { ...done, evidence: ['./port.json'] }, /^online: \.\/port\.json is no/u],
    ['done with the plan', { ...done, evidence: ['docs/port-plan.md'] }, /^online: docs\/port-plan\.md is no/u],
    ['done with a folder', { ...done, evidence: ['docs'] }, /^online: docs is no/u],
    ['done with a file outside', { ...done, evidence: ['docs/../../../../../../etc/hosts'] }, /etc\/hosts is no/u],
  ])('fails when a vertical is %s', (_, online, expected) => {
    const all: Record<string, unknown> = { ...verticals(), online };
    if (online === undefined) delete all.online;
    const found = problems({ verticals: all });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(expected);
  });

  it('refuses to skip what every game has, whatever the reason', () => {
    for (const id of ALWAYS)
      expect(problems({ verticals: { ...verticals(), [id]: { state: 'skipped', reason: 'No time' } } })).toEqual([
        `${id}: every port has this one; it cannot be skipped`,
      ]);
  });

  /* Each stage has its own exit, so a first playable version is not held back by verticals nobody has begun. */
  it('asks only for the stages up to the one the record is in', () => {
    const open = { playable: [], verticals: {}, units: [{ id: 'view', files: ['port/screen.lua'], state: 'todo' }] };
    expect(problems({ ...open, stage: 'research' })).toEqual([]);
    expect(problems({ ...open, stage: 'playable' })).toEqual([
      'unit view: todo',
      'playable: no evidence that a stranger can play and come back',
    ]);
    expect(problems({ stage: 'closing' })).toEqual(['closing: no evidence of the closing check']);
    expect(problems({ stage: 'done', closing: ['#30'] })).toEqual([]);
  });

  it('asks for a plan with units before anybody is sent off to build', () => {
    expect(problems({ stage: 'research', plan: 'docs/none.md', units: [] })).toEqual([
      'plan: no docs/none.md',
      'units: the plan has no units of work',
    ]);
  });

  /* Two agents in one file overwrite each other, and a folder holds its files. */
  it('names two units that own the same file', () => {
    const units = [
      { id: 'view', files: ['port'], ...done },
      { id: 'input', files: ['./port/keys.lua'], ...done },
      { id: 'saves', files: ['portable.ts'], ...done },
    ];
    expect(problems({ units })).toEqual(['units view and input both own port/keys.lua']);
  });

  it('names an id used twice, and a unit that owns everything', () => {
    const file = (id: string, path: string) => ({ id, files: [path], ...done });
    expect(problems({ units: [file('view', 'a'), file('view', 'a')] })).toEqual(['unit view: the id is used twice']);
    expect(problems({ units: [file('all', '.'), file('view', 'a')] })).toEqual(['units all and view both own a']);
  });

  /* A port left at its first playable version passes its stage, so every pull request has to say what is open. */
  it('has a warning for gm check while verticals are open, and none for other games', () => {
    expect(portWarnings(port(record({ stage: 'playable', verticals: {} }))).join()).toContain(
      'still open: screen, controls',
    );
    expect(portWarnings(port(record({ stage: 'done' })))).toEqual(['port: closing: no evidence of the closing check']);
    expect(portWarnings(port(record()))).toEqual([]);
    expect(portWarnings(port(undefined))).toEqual([]);
  });

  it('asks what the build does while a question is open', () => {
    const open = { question: 'May the title change?', for: 'author' };
    expect(problems({ decisions: [open] })).toEqual([
      'decision "May the title change?": open, and nothing says what the build does meanwhile',
    ]);
    expect(problems({ decisions: [{ ...open, meanwhile: 'The title stays.' }] })).toEqual([]);
    expect(problems({ decisions: [{ ...open, answer: 'Yes' }] })).toEqual([]);
  });

  it('reports a mistyped name instead of passing over it', () => {
    expect(problems({ verticals: { ...verticals(), contrls: done } }).join(' ')).toMatch(/contrls/u);
    expect(problems({ stage: 'polish' }).join(' ')).toMatch(/stage/u);
  });
});

describe('gm check port, as agents meet it', () => {
  it('finds the record of an overlay from the root, and says what is left', async () => {
    const root = port(record({ stage: 'playable', verticals: { screen: done } }), 'ogm');
    execFileSync('git', ['init', '-q', root]);
    const passed = await gm(['check', 'port'], { cwd: root });
    expect(passed.code, passed.err.join('\n')).toBe(0);
    expect(passed.out.join('\n')).toContain('stage playable: passed');
    expect(passed.out.join('\n')).toContain('still open: controls, menus');
  });

  it('fails without a record', async () => {
    const missing = await gm(['check', 'port'], { cwd: port(undefined) });
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain('port.json');
  });

  /* An agent works from the page: a vertical it does not describe would be marked done by guesswork. */
  it('has a section in the skill for every vertical, and the template in the skill passes', () => {
    const skill = fileURLToPath(new URL('../../../skills/gm-import-game/', import.meta.url));
    const page = readFileSync(join(skill, 'references/verticals.md'), 'utf8');
    for (const id of VERTICALS) expect(page).toMatch(new RegExp(`^## .*\\(\`${id}\`\\)$`, 'mu'));
    const template = /```json\n([\s\S]*?)```/u.exec(
      readFileSync(join(skill, 'references/port-record.md'), 'utf8'),
    )![1]!;
    expect(checkPort(port(JSON.parse(template))).problems).toEqual([]);
  });
});
