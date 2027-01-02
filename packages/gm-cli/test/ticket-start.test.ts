import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  missingLabels,
  readCapabilities,
  readLabelAliases,
  readRoles,
  renderInstanceTemplate,
} from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { rolesLineProblems } from '../src/roles-line-check.js';
import { gm, tempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKILLS = join(ROOT, 'skills');
const HOOK = join(ROOT, 'scripts/roles/preload-hook.mjs');
const HOOK_LIMIT = 10_000;

type LabelEvent = { event: string; actor: { type: string } | null; label?: { name: string } };
type Issue = {
  number: number;
  title: string;
  body?: string;
  labels: string[];
  pull?: boolean;
  events?: LabelEvent[];
};

/** A PATH whose `gh` answers from `issues` and writes each change it is asked for to a log. */
function github(issues: Issue[] | 'down'): { env: Record<string, string>; changes(): string[]; reads(): string[] } {
  const dir = tempDir('gm-ticket-gh-');
  const log = join(dir, 'log');
  const readLog = join(dir, 'reads');
  const rows = issues === 'down' ? [] : issues;
  const shown = rows.map(({ labels, pull, ...issue }) => ({
    ...issue,
    labels: labels.map((name) => ({ name })),
    ...(pull ? { pull_request: {} } : {}),
  }));
  writeFileSync(
    join(dir, 'gh'),
    `#!${process.execPath}
const args = process.argv.slice(2);
if (${issues === 'down'}) { console.error('error connecting to api.github.com'); process.exit(1); }
const issues = ${JSON.stringify(shown)};
if (args.includes('-X')) { require('node:fs').appendFileSync(${JSON.stringify(log)}, args.slice(1).join(' ') + '\\n'); process.exit(0); }
const path = args.find((arg) => arg.startsWith('repos/'));
require('node:fs').appendFileSync(${JSON.stringify(readLog)}, path + '\\n');
const events = /\\/issues\\/(\\d+)\\/events\\?per_page=(\\d+)&page=(\\d+)$/.exec(path)?.slice(1).map(Number);
if (events) {
  const [number, size, page] = events;
  const all = issues.find((issue) => issue.number === number).events ?? [];
  console.log(JSON.stringify(all.slice((page - 1) * size, page * size)));
  process.exit(0);
}
if (path.includes('/issues?')) console.log(JSON.stringify(path.endsWith('page=1') ? issues : []));
else console.log(JSON.stringify(issues.find((issue) => path.endsWith('/issues/' + issue.number))));
`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  return {
    env: { PATH: `${dir}:${process.env.PATH}` },
    changes: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    reads: () => (existsSync(readLog) ? readFileSync(readLog, 'utf8').trim().split('\n') : []),
  };
}

const included = (line: string) => [...line.matchAll(/(\S+)@[0-9a-f]{12}/g)].map((match) => match[1]!);

describe('the labels a ticket is missing', () => {
  const missing = (title: string, labels: string[] = [], body = '', ...removed: string[]) =>
    missingLabels({ number: 1, title, body, labels }, readRoles(SKILLS), readCapabilities(SKILLS), removed);

  it('names the area and the roles its title says', () => {
    expect(missing('The boss attack does no damage').add).toEqual(['area:play', 'role:combat']);
    expect(missing('CI: the lint job runs twice').add).toEqual(['area:software', 'role:tooling']);
    expect(missing('Cloudflare deploy stops half way').add).toEqual(['area:software', 'role:service']);
    expect(missing('Editor: find what is placed').add).toEqual(['area:software', 'role:app']);
  });

  it("leaves a person's labels alone", () => {
    expect(missing('The boss attack does no damage', ['area:sound'])).toEqual({ add: [], remove: [] });
    expect(missing('The boss attack does no damage', ['role:ui', 'priority:1'])).toEqual({
      add: ['area:look'],
      remove: [],
    });
  });

  it('reads an old label as the one it leads to (#4687)', () => {
    const old = (label: string) =>
      missingLabels(
        { number: 1, title: 'The boss attack does no damage', body: '', labels: [label] },
        readRoles(SKILLS),
        readCapabilities(SKILLS),
        undefined,
        readLabelAliases(SKILLS),
      ).add;
    expect(old('role:design')).toEqual(['area:look']);
    expect(old('role:visual')).toEqual(['area:look']);
  });

  it('says area:unsure when nothing matches, and takes it back once something does', () => {
    expect(missing('Something else entirely').add).toEqual(['area:unsure']);
    expect(missing('Something else entirely', ['area:unsure'])).toEqual({ add: [], remove: [] });
    expect(missing('The boss attack does no damage', ['area:unsure'])).toEqual({
      add: ['area:play', 'role:combat'],
      remove: ['area:unsure'],
    });
    expect(missing('Something else', ['area:unsure', 'area:play'])).toEqual({ add: [], remove: ['area:unsure'] });
  });

  it('is not sure of a role that only the body names', () => {
    expect(missing('Follow-up', [], 'The boss attack does damage through the shield.').add).toEqual(['area:play']);
    expect(missing('Follow-up', [], 'Seen on a map.').add).toEqual(['area:unsure']);
  });

  it('does not put back a label somebody took off', () => {
    expect(missing('The boss attack does no damage', [], '', 'area:play').add).toEqual(['area:unsure']);
    expect(missing('The boss attack does no damage', [], '', 'role:combat').add).toEqual(['area:play']);
  });

  it('gives an automatic failure report role:qa, whatever its text says', () => {
    expect(missing('MVP preview check fails: voice-webkit').add).toEqual(['area:check', 'role:qa']);
    expect(missing('Crash: TypeError in some-game: x is undefined').add).toEqual(['area:check', 'role:qa']);
  });
});

describe('gm skills label', () => {
  const issues = [
    { number: 7, title: 'The boss attack does no damage', labels: [] },
    { number: 8, title: 'Its own label', labels: ['area:sound'] },
    { number: 9, title: 'A pull request', labels: [], pull: true },
  ];

  it('shows what it would add, and adds it with --apply', async () => {
    const { env, changes } = github(issues);
    const dry = await gm(['skills', 'label', '--ticket', '7'], { cwd: ROOT, env });
    expect(dry.out).toEqual(['#7 + area:play role:combat  The boss attack does no damage']);
    expect(changes()).toEqual([]);
    await gm(['skills', 'label', '--ticket', '7', '--apply'], { cwd: ROOT, env });
    expect(changes()).toEqual([
      '-X POST repos/{owner}/{repo}/issues/7/labels -f labels[]=area:play -f labels[]=role:combat',
    ]);
  });

  it('sweeps the open tickets, dry unless told otherwise, and passes pull requests by', async () => {
    const { env, changes } = github(issues);
    const dry = await gm(['skills', 'label', '--sweep'], { cwd: ROOT, env });
    expect(dry.out).toHaveLength(2);
    expect(dry.out[1]).toBe('1 of 2 open tickets miss a label; nothing was changed (--apply)');
    expect(changes()).toEqual([]);
    expect((await gm(['skills', 'label', '--sweep', '--apply'], { cwd: ROOT, env })).code).toBe(0);
    expect(changes()).toHaveLength(1);
  });

  it('runs in the workflows without an install in core, and through gm in a games repository', () => {
    const { env, changes } = github(issues);
    execFileSync(process.execPath, ['scripts/roles/label.mjs', '--ticket', '7', '--apply'], {
      cwd: ROOT,
      env: { ...process.env, ...env },
    });
    expect(changes()).toHaveLength(1);
    const core = readFileSync(join(ROOT, '.github/workflows/ticket-roles.yml'), 'utf8');
    const games = renderInstanceTemplate().files.find(({ path }) => path === '.github/workflows/ticket-roles.yml')!;
    for (const text of [core, games.content]) {
      const workflow = parse(text) as { on: { issues: { types: string[] } }; permissions: Record<string, string> };
      expect(workflow.on.issues.types).toEqual(['opened', 'edited', 'unlabeled']);
      expect(workflow.permissions).toEqual({ contents: 'read', issues: 'write' });
    }
    expect(core).toContain('node scripts/roles/label.mjs --ticket "$ISSUE" --removed "$REMOVED" --apply');
    expect(games.content).toContain('pnpm exec gm skills label --ticket "$ISSUE" --removed "$REMOVED" --apply');
  });
});

describe('a label a person took off', () => {
  const event = (name: string, label: string, type = 'User'): LabelEvent => ({
    event: name,
    actor: { type },
    label: { name: label },
  });
  const off = (label: string, type?: string) => event('unlabeled', label, type);
  const label = async (labels: string[], events: LabelEvent[], ...args: string[]) => {
    const fake = github([{ number: 7, title: 'The boss attack does no damage', labels, events }]);
    const { code } = await gm(['skills', 'label', '--ticket', '7', '--apply', ...args], { cwd: ROOT, env: fake.env });
    expect(code).toBe(0);
    return fake.changes();
  };
  const added = (...labels: string[]) => [
    `-X POST repos/{owner}/{repo}/issues/7/labels ${labels.map((name) => `-f labels[]=${name}`).join(' ')}`,
  ];

  it('stays off when the ticket is edited later', async () => {
    expect(await label(['role:combat', 'area:unsure'], [off('area:play')])).toEqual([]);
  });

  it('stays off when area and role went together', async () => {
    const events = [off('area:play'), off('role:combat')];
    expect(await label(['area:unsure'], events, '--removed', 'role:combat')).toEqual([]);
  });

  it('is found on a later page of events, also when its person is gone', async () => {
    const before = Array.from({ length: 100 }, () => event('labeled', 'priority:1'));
    const gone = { ...off('area:play'), actor: null };
    expect(await label(['role:combat', 'area:unsure'], [...before, gone])).toEqual([]);
  });

  it('counts no longer once a person puts it back, but does when only a workflow did', async () => {
    const back = (type?: string) => [off('role:combat'), event('labeled', 'role:combat', type)];
    expect(await label([], back())).toEqual(added('area:play', 'role:combat'));
    expect(await label([], back('Bot'))).toEqual(added('area:play'));
  });

  it("is not one that a workflow took off, nor the script's own area:unsure", async () => {
    const events = [off('area:play', 'Bot'), off('area:unsure', 'Bot'), off('area:unsure')];
    expect(await label([], events)).toEqual(added('area:play', 'role:combat'));
  });

  it('costs a sweep a request only for a ticket about to get a label', async () => {
    const title = 'The boss attack does no damage';
    const { env, reads } = github([
      { number: 7, title, labels: [] },
      { number: 8, title, labels: ['area:play'] },
      { number: 9, title: 'Something else entirely', labels: [] },
    ]);
    await gm(['skills', 'label', '--sweep'], { cwd: ROOT, env });
    expect(reads().filter((path) => path.includes('/events'))).toEqual([
      'repos/{owner}/{repo}/issues/7/events?per_page=100&page=1',
    ]);
  });
});

describe('gm skills preload', () => {
  const preload = (...args: string[]) => gm(['skills', 'preload', ...args], { cwd: ROOT });

  it('starts with the list, then gm-core, the skills in full, the other roles and how to find more', async () => {
    const { code, out } = await preload('--labels', 'area:play,role:combat');
    const text = out.join('\n');
    expect(code).toBe(0);
    expect(out[0]).toMatch(/^Skills preloaded for area:play role:combat: gm-core@[0-9a-f]{12} gm-combat@/);
    const order = [
      readFileSync(join(SKILLS, 'gm-core/SKILL.md'), 'utf8').trim(),
      readFileSync(join(SKILLS, 'gm-combat/SKILL.md'), 'utf8').trim(),
      '- `role:progression`: ',
      '## Finding more',
    ].map((part) => text.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).not.toContain('- `role:combat`: ');
  });

  it('gives the same skills as aiur for every label', async () => {
    const config = JSON.parse((await gm(['skills', 'config', '--json'], { cwd: ROOT })).out[0]!) as {
      by_label: Record<string, string[]>;
    };
    const labels = Object.keys(config.by_label);
    expect(labels).toEqual(expect.arrayContaining(['area:software', 'area:unsure', 'role:app', 'phase:build']));
    for (const label of labels) {
      const area = /^(?:area|role):/.test(label) ? [] : ['area:play'];
      const { code, out } = await preload('--labels', [...area, label].join(','));
      expect(code, label).toBe(0);
      const want = new Set(['gm-core', ...config.by_label[label]!]);
      expect(new Set(included(out[0]!)), label).toEqual(want);
    }
  });

  it('lists every area and role for area:unsure', async () => {
    const text = (await preload('--labels', 'area:unsure')).out.join('\n');
    for (const { label } of readRoles(SKILLS)) expect(text).toContain(`- \`${label}\`: `);
  });

  it('keeps whole skills within --max-bytes and names the others to read first', async () => {
    const { out } = await preload('--labels', 'role:combat', '--max-bytes', '16000');
    const text = out.join('\n');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16000);
    expect(included(out[0]!)).not.toContain('gm-core');
    expect(included(out[0]!).length).toBeGreaterThan(0);
    expect(text).toMatch(/Read this first[^\n]*\n\n1\. gm-core: skills\/gm-core\/SKILL\.md\n/);
    for (const name of included(out[0]!))
      expect(text).toContain(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8').trim());
    expect(await preload('--labels', 'role:combat', '--max-bytes', '100')).toMatchObject({ code: 1 });
  });

  it('refuses an unknown label and a ticket without an area', async () => {
    const unknown = await preload('--labels', 'area:play,role:painter');
    expect(unknown).toMatchObject({ code: 1, out: [] });
    expect(unknown.err.join('\n')).toContain('role:painter');
    expect((await preload('--labels', 'area:play,phase:nothing')).code).toBe(1);
    const none = await preload('--labels', 'phase:build');
    expect(none).toMatchObject({ code: 1, out: [] });
    expect(none.err.join('\n')).toContain('no area');
  });

  it("reads a ticket's labels and passes by those that are not about skills", async () => {
    const { env } = github([{ number: 7, title: 'x', labels: ['priority:1', 'area:sound'] }]);
    const { code, out } = await gm(['skills', 'preload', '--ticket', '7'], { cwd: ROOT, env });
    expect(code).toBe(0);
    expect(out[0]).toMatch(/^Skills preloaded for #7 \(area:sound\): gm-core@/);
    const down = await gm(['skills', 'preload', '--ticket', '7'], { cwd: ROOT, env: github('down').env });
    expect(down).toMatchObject({ code: 1, out: [] });
  });
});

describe('the hook on the first prompt', () => {
  const issues = [{ number: 4682, title: 'x', labels: ['area:software', 'role:app'] }];
  function hook(prompt: string, options: { env?: Record<string, string>; transcript?: string } = {}) {
    const result = spawnSync(process.execPath, [HOOK], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...(options.env ?? github(issues).env) },
      input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, transcript_path: options.transcript }),
    });
    expect(result.status).toBe(0);
    if (!result.stdout) return '';
    const answer = JSON.parse(result.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(answer.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit');
    expect(answer.hookSpecificOutput.additionalContext.length).toBeLessThanOrEqual(HOOK_LIMIT);
    return answer.hookSpecificOutput.additionalContext;
  }

  it('is in the project settings, with five seconds', () => {
    const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as {
      hooks: { UserPromptSubmit: { hooks: { command: string; timeout: number }[] }[] };
    };
    const [entry] = settings.hooks.UserPromptSubmit[0]!.hooks;
    expect(entry!.command).toContain('scripts/roles/preload-hook.mjs');
    expect(entry!.timeout).toBe(5);
  });

  it.each(['4682', '#4682', 'Work on ticket 4682.', 'https://github.com/aiur-team/open-game-maker/issues/4682'])(
    'hands over the skills for %s',
    (prompt) => {
      const text = hook(prompt);
      expect(text).toMatch(/^Skills preloaded for #4682 \(area:software role:app\): /);
      expect(text).toContain('1. gm-core: skills/gm-core/SKILL.md');
    },
  );

  it.each(['make the menu bigger', 'port 4682 is taken', 'see other/repo#4682', 'colour #468299'])(
    'says nothing to %s',
    (prompt) => expect(hook(prompt)).toBe(''),
  );

  it('says nothing when a launcher did it already, for a pull request, and after the first prompt', () => {
    expect(hook('Skills preloaded for #4682 (area:software): gm-core@0123456789ab\n\n#4682')).toBe('');
    expect(hook('#4682', { env: github([{ ...issues[0]!, pull: true }]).env })).toBe('');
    const transcript = join(tempDir('gm-hook-'), 'session.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'user' })}\n`);
    expect(hook('#4682', { transcript })).not.toBe('');
    writeFileSync(transcript, `${JSON.stringify({ type: 'user' })}\n${JSON.stringify({ type: 'assistant' })}\n`);
    expect(hook('#4682', { transcript })).toBe('');
  });

  it('says so and lets the session go on when GitHub cannot be reached or the ticket has no area', () => {
    expect(hook('#4682', { env: github('down').env })).toContain('GitHub could not be reached');
    expect(hook('#4682', { env: github([{ ...issues[0]!, labels: [] }]).env })).toContain('no area');
  });

  it('starts a ticket that carries only an old label', () => {
    const start = (label: string) => hook('#4682', { env: github([{ ...issues[0]!, labels: [label] }]).env });
    expect(start('role:visual')).toMatch(/^Skills preloaded for #4682 \(area:look\): /);
    expect(start('role:design')).toMatch(/^Skills preloaded for #4682 \(role:ui\): /);
  });

  it('gives up on a silent GitHub before the session does', () => {
    const dir = tempDir('gm-hook-slow-');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\nexec sleep 20\n');
    chmodSync(join(dir, 'gh'), 0o755);
    const start = Date.now();
    expect(hook('#4682', { env: { PATH: `${dir}:${process.env.PATH}` } })).toContain('GitHub could not be reached');
    expect(Date.now() - start).toBeLessThan(5000);
  });
});

describe('the Roles line of a pull request', () => {
  const problems = (line: string) => rolesLineProblems(`Closes #1\n\n${line}\n`, readRoles(SKILLS));

  it('accepts the one form', () => {
    expect(problems('Roles: used role:app, role:ui; added role:ui; dropped none')).toEqual([]);
    expect(problems('- Roles: used `app`; added none; dropped `tooling`')).toEqual([]);
  });

  it('accepts the name a role had before', () => {
    const body = 'Roles: used visual; added none; dropped role:design';
    expect(rolesLineProblems(body, readRoles(SKILLS), readLabelAliases(SKILLS))).toEqual([]);
  });

  it('names the fix when it is missing or wrong, and the role that does not exist', () => {
    expect(problems('')[0]).toContain('Roles: used <roles>; added <roles>; dropped <roles>');
    expect(problems('Roles: app')[0]).toContain('Roles: used <roles>; added <roles>; dropped <roles>');
    expect(problems('Roles: used painter; added none; dropped none')[0]).toContain('role:painter');
    expect(problems('Roles: used <roles>; added none; dropped none')).toHaveLength(1);
  });
});
