import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { command } from '../src/commands/work/pr-check.js';
import type { GmContext } from '../src/command.js';
import { tempDir } from './helpers.js';

it('warns about all missing related work while retaining the ticket link gate', async () => {
  const root = tempDir('gm-pr-check-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'base');
  mkdirSync(join(root, 'apps', 'web'), { recursive: true });
  writeFileSync(join(root, 'apps', 'web', 'package.json'), '{}');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'combat.ts'), 'export {};');
  git('add', '-A');
  git('commit', '-qm', 'combat');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$2$3" in\n  *issues/10/comments*) printf '%s\\n' '{"body":"**Overlap review**\\n\\nBefore dispatch for #10: Extend existing open PR #33.","author_association":"OWNER","created_at":"2026-11-26T00:00:00Z"}' ;;\n  *issues/10*) echo '{"number":10,"labels":[{"name":"feature:combat"}]}' ;;\n  *issues?*) echo '{"number":10,"labels":[]}'; echo '{"number":11,"labels":[]}' ;;\n  *pulls/22/files*) echo '"src/combat.ts"' ;;\n  *pulls/22) echo '{"changed_files":1}' ;;\n  *pulls?*) echo '{"number":22,"state":"open","body":"Closes #11","head":{"ref":"aiur/11"}}' ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const errors: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${bin}:${process.env.PATH}` },
    json: false,
    err: (line: string) => errors.push(line),
    out() {},
  } as GmContext;
  const body =
    'Closes #10\n\nRoles: used none; added none; dropped none\n\n## Related work\nReused: none\nOverlap: none\nVerdict: build\n';
  writeFileSync(join(root, 'pr.md'), body);
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  expect(errors.join('\n')).toContain('overlapping PR #22');
  expect(errors.join('\n')).toContain("overlap review's target #33");
  errors.length = 0;
  writeFileSync(join(root, 'pr.md'), body.replace('Overlap: none', 'Overlap: extends #22 and extends #33'));
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  const output: string[] = [];
  const jsonCtx = { ...ctx, json: true, out: (line: string) => output.push(line) } as GmContext;
  writeFileSync(
    join(root, 'pr.md'),
    'Closes #10\n\nRoles: used none; added none; dropped none\n\n## Related work\nOverlap: none\n',
  );
  expect(await command.run(jsonCtx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  expect(JSON.parse(output.pop()!).warnings.join('\n')).toContain('Related work needs Reused:');
  writeFileSync(join(root, 'pr.md'), '## Related work\nOverlap: none\n');
  expect(await command.run(jsonCtx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
  expect(JSON.parse(output.pop()!).problems.join('\n')).toContain('PR must link its ticket');
  writeFileSync(join(root, 'pr.md'), body.replace('Overlap: none', 'Overlap: extends #22 and extends #33'));
  const complete = readFileSync(join(bin, 'gh'), 'utf8');
  writeFileSync(join(bin, 'gh'), complete.replace('"changed_files":1', '"changed_files":2'));
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  expect(errors.join('\n')).toContain('expected 2, received 1');
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$2$3" in\n  *issues/10/comments*) exit 0 ;;\n  *issues/10) echo '{"number":10,"labels":[]}' ;;\n  *pulls?*) exit 0 ;;\n  *) exit 1 ;;\nesac\n`,
  );
  errors.length = 0;
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  expect(errors.join('\n')).toContain('No trusted overlap-review note for #10');
  expect(errors.join('\n')).toContain('No feature label is projected on linked ticket #10');
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "GitHub unavailable" >&2\nexit 1\n');
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
  expect(errors.join('\n')).toContain('Could not check the closing tickets for real-path proof');
  expect(errors.join('\n')).toContain('gh failed: GitHub unavailable');
  writeFileSync(join(root, 'pr.md'), body.replace('Closes', 'Refs'));
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
});

it('requires a ticket link for documentation-only PRs without reading GitHub', async () => {
  const root = tempDir('gm-pr-docs-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'base');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(root, 'README.md'), 'docs change');
  git('add', '-A');
  git('commit', '-qm', 'docs');
  writeFileSync(join(root, 'pr.md'), '');
  const ctx = { cwd: root, env: { PATH: process.env.PATH }, json: false, err() {}, out() {} } as GmContext;
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
});

it('keeps unrelated standalone docs independent of label lookup while checking UI design docs', async () => {
  const root = tempDir('gm-pr-standalone-docs-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'base');
  git('add', 'README.md');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(root, 'README.md'), 'updated');
  git('add', 'README.md');
  git('commit', '-qm', 'docs');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho unavailable >&2\nexit 1\n');
  chmodSync(join(bin, 'gh'), 0o755);
  writeFileSync(join(root, 'pr.md'), 'Refs #10\n\nRoles: used none; added none; dropped none\n');
  const ctx = { cwd: root, env: { PATH: `${bin}:${process.env.PATH}` }, json: false, err() {}, out() {} } as GmContext;
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  mkdirSync(join(root, 'design'), { recursive: true });
  writeFileSync(join(root, 'design', 'ui.md'), 'UI design');
  git('add', 'design');
  git('commit', '-qm', 'ui design');
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
  git('rm', '-r', 'design');
  mkdirSync(join(root, 'docs', 'design'), { recursive: true });
  writeFileSync(join(root, 'docs', 'design', 'hud.md'), 'HUD design');
  git('add', 'docs');
  git('commit', '-qm', 'move design docs');
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
  git('rm', '-r', 'docs');
  mkdirSync(join(root, 'src', 'ui'), { recursive: true });
  writeFileSync(join(root, 'src', 'ui', 'hud.md'), 'HUD design');
  git('add', 'src');
  git('commit', '-qm', 'move ui docs');
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(1);
});

it('checks direct ticket PR overlap when the linked ticket has no feature label', async () => {
  const root = tempDir('gm-pr-unfeatured-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'base');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'session-search.ts'), 'export {};');
  git('add', '-A');
  git('commit', '-qm', 'session search');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$2$3" in\n  *issues/10/comments*) printf '%s\\n' '{"body":"**Overlap review**\\n\\nBefore dispatch for #10: Build.","author_association":"OWNER","created_at":"2026-11-29T00:00:00Z"}' ;;\n  *issues/10) echo '{"number":10,"labels":[]}' ;;\n  *pulls/22/files*) echo '"src/session-search.ts"' ;;\n  *pulls/22) echo '{"changed_files":1}' ;;\n  *pulls?*) echo '{"number":22,"state":"open","body":"Refs #10","head":{"ref":"feature/session-search"}}' ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const errors: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${bin}:${process.env.PATH}` },
    json: false,
    err: (line: string) => errors.push(line),
  } as GmContext;
  writeFileSync(
    join(root, 'pr.md'),
    'Closes #10\n\nRoles: used none; added none; dropped none\n\n## Related work\nReused: none\nOverlap: none\nVerdict: build\n',
  );

  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
  expect(errors.join('\n')).toContain('overlapping PR #22');
  expect(errors.join('\n')).toContain('No feature label is projected on linked ticket #10');
  writeFileSync(
    join(root, 'pr.md'),
    'Closes #10\n\nRoles: used none; added none; dropped none\n\n## Related work\nReused: none\nOverlap: extends #22\nVerdict: build\n',
  );
  errors.length = 0;
  expect(await command.run(ctx, [], { body: 'pr.md', base: 'origin/main', pr: 99 })).toBe(0);
});
