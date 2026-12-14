import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { tempDir } from './helpers.js';
import { command, matchingPreferences } from '../src/commands/work/search.js';
import { readPreferences } from '../src/preferences.js';
import { preferencesDirectory } from '../src/commands/prefs/list.js';
import { matchesWorkTicket } from '../src/work-io.js';
import type { GmContext } from '../src/command.js';

it('matches local ticket references without confusing another repository for this one', () => {
  const members = new Set([12]);
  expect(matchesWorkTicket('Refs other/repo#12', 'unrelated', members)).toBe(false);
  expect(matchesWorkTicket('Refs #12', 'unrelated', members)).toBe(true);
  expect(matchesWorkTicket('', 'aiur/12-attack', members)).toBe(true);
});

it('finds in-flight feature work, its files and decisions', async () => {
  const root = tempDir('gm-work-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', root]);
  mkdirSync(join(root, 'docs', 'dusk'), { recursive: true });
  writeFileSync(
    join(root, 'docs', 'dusk', 'decisions.json'),
    JSON.stringify([
      { id: 'combat-style', answer: 'swords' },
      { id: 'combat-preferred', answer: 'stale' },
    ]),
  );
  mkdirSync(join(root, 'games', 'local', 'docs'), { recursive: true });
  writeFileSync(join(root, 'games', 'local', 'docs', 'decisions.json'), JSON.stringify([{ id: 'combat-local' }]));
  mkdirSync(join(root, 'games', 'dusk', 'docs'), { recursive: true });
  writeFileSync(join(root, 'games', 'dusk', 'docs', 'decisions.json'), JSON.stringify([{ id: 'combat-preferred' }]));
  mkdirSync(join(root, 'docs', 'root-only'), { recursive: true });
  writeFileSync(join(root, 'docs', 'root-only', 'decisions.json'), JSON.stringify([{ id: 'combat-root' }]));
  mkdirSync(join(root, 'src', 'combat'), { recursive: true });
  writeFileSync(join(root, 'src', 'combat', 'attack.ts'), '');
  execFileSync('git', ['-C', root, 'add', 'src/combat/attack.ts']);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const aiur = join(bin, 'aiur-main');
  writeFileSync(
    aiur,
    `#!/bin/sh\nif [ "$3" = "--json" ]; then\n  echo '{"features":[{"key":"combat","label":"Combat"}]}'\nelse\n  echo '{"feature":{"key":"combat","label":"Combat"},"members":[{"id":12,"epic":"animation"}],"also":[]}'\nfi\n`,
  );
  chmodSync(aiur, 0o755);
  const gh = join(bin, 'gh');
  writeFileSync(
    gh,
    `#!/bin/sh\ncase "$2$3" in\n  *issues*) echo '{"number":12,"title":"Animate attack","state":"open","body":"Combat","updated_at":"2026-11-01"}' ;;\n  *pulls/22/files*) echo '"src/attack.ts"' ;;\n  *pulls/22) echo '{"changed_files":1}' ;;\n  *pulls*) echo '{"number":22,"title":"Attack","state":"open","body":"Refs #12","head":{"ref":"aiur/12-attack"},"updated_at":"2026-11-01","merged_at":null}' ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(gh, 0o755);
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: `${bin}:${process.env.PATH}` },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;
  expect(await command.run(context, ['combat'], {})).toBe(0);
  const report = JSON.parse(output[0]!);
  expect(report.issues.map((issue: { number: number }) => issue.number)).toEqual([12]);
  expect(report.pulls[0].files).toEqual(['src/attack.ts']);
  expect(report.decisions.map((entry: { decision: { id: string } }) => entry.decision.id)).toEqual(
    expect.arrayContaining(['combat-preferred', 'combat-local', 'combat-root', 'combat-style']),
  );
  /* The game-local entry wins its id: the stale root copy is never reported beside it. */
  expect(JSON.stringify(report.decisions)).not.toContain('stale');
  expect(report.paths).toContain('src/combat/attack.ts');
  expect(report.limitations).toContain('Asset catalog unavailable.');
  output.length = 0;
  expect(await command.run(context, ['attack'], {})).toBe(0);
  expect(JSON.parse(output[0]!).features[0].feature.key).toBe('combat');
});

it('returns matching tickets and package/service/skill paths without a feature registry match', async () => {
  const root = tempDir('gm-work-unfeatured-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', root]);
  for (const path of [
    'packages/api/src/session-search.ts',
    'services/worker/src/session-search.ts',
    'skills/gm-core/session-search.md',
  ]) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), '');
    execFileSync('git', ['-C', root, 'add', path]);
  }
  execFileSync('git', [
    '-C',
    root,
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '-qm',
    'fixture',
  ]);
  execFileSync('git', ['-C', root, 'branch', 'aiur/88-session-search']);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'aiur-main'), '#!/bin/sh\necho \'{"features":[]}\'\n');
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$2$3" in\n  *issues*) echo '{"number":88,"title":"Session search service","state":"open","body":"Shared session search API","assignee":{"login":"api-owner"},"updated_at":"2026-11-29"}'; echo '{"number":89,"title":"Session search monitor","state":"open","body":"Unassigned session search monitoring","assignee":null,"assignees":[],"updated_at":"2026-11-29"}' ;;\n  *pulls/22/files*) echo '"packages/api/src/session-search.ts"' ;;\n  *pulls/22) echo '{"changed_files":1}' ;;\n  *pulls?*) echo '{"number":22,"title":"Session API","state":"open","body":"Refs #88","head":{"ref":"aiur/88-session-search"}}' ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(bin, 'aiur-main'), 0o755);
  chmodSync(join(bin, 'gh'), 0o755);
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: `${bin}:${process.env.PATH}` },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;

  expect(await command.run(context, ['session search'], {})).toBe(0);
  const report = JSON.parse(output[0]!);
  expect(report.features).toEqual([]);
  expect(report.ticketMatches.map((issue: { number: number }) => issue.number)).toEqual([88, 89]);
  expect(report.ticketMatches[0].owner).toBe('api-owner');
  expect(report.ticketMatches[1].owner).toBeNull();
  expect(report.pulls.map((pull: { number: number }) => pull.number)).toEqual([22]);
  expect(report.pulls[0].files).toEqual(['packages/api/src/session-search.ts']);
  expect(report.branches).toEqual([expect.stringContaining('refs/heads/aiur/88-session-search')]);
  expect(report.paths).toEqual(
    expect.arrayContaining([
      'packages/api/src/session-search.ts',
      'services/worker/src/session-search.ts',
      'skills/gm-core/session-search.md',
    ]),
  );
});

/* #1399 point 4: a worker searching a topic must see the creator's standing preferences on it before building. */
it('reports active creator preferences that match the topic and skips superseded ones', () => {
  const registry = readPreferences(preferencesDirectory);
  const found = matchingPreferences(registry, new Set(['controller']));
  expect(found.map((entry) => entry.id)).toContain('controller-icons');
  expect(found.every((entry) => entry.status === 'active')).toBe(true);
  expect(matchingPreferences(registry, new Set(['zzzunmatched']))).toEqual([]);
});
