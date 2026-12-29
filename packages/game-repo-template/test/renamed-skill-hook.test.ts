import { execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { renderDaemonFiles } from '../src/index.js';
import { skillPackVersion } from '../src/skills.js';

vi.setConfig({ testTimeout: 30_000 });

const HOOK_PATH = (process.env.PATH ?? '')
  .split(':')
  .filter((dir) => !dir.includes('/.aiur-runtime/'))
  .join(':');

function write(root: string, path: string, content: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** A game that committed the pack holding `gm-old`, with the links and the lock that a sync writes. */
function game(): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-rename-game-'));
  for (const name of ['gm-core', 'gm-release-version', 'gm-old', 'gm-design-loop'])
    write(root, `.claude/skills/${name}/SKILL.md`, name);
  write(root, '.claude/skills/vendor/phaser/cameras/SKILL.md', 'cameras');
  execFileSync('ln', ['-s', 'vendor/phaser/cameras', join(root, '.claude/skills/cameras')]);
  for (const parent of ['.codex', '.agents'])
    for (const [name, target] of [
      ['gm-core', '../../.claude/skills/gm-core'],
      ['gm-old', '../../.claude/skills/gm-old'],
      ['gm-mine', '../../elsewhere/gm-mine'],
      ['cameras', '../../.claude/skills/vendor/phaser/cameras'],
    ]) {
      mkdirSync(join(root, parent, 'skills'), { recursive: true });
      execFileSync('ln', ['-s', target!, join(root, parent, 'skills', name!)]);
    }
  write(root, 'skills.lock', JSON.stringify({ pack: skillPackVersion(join(root, '.claude/skills'), '0.0.0') }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  return root;
}

it.each(['repair', 'scope', 'feature'])('a %s workspace takes a renamed skill and drops the old name', async (kind) => {
  const pack = mkdtempSync(join(tmpdir(), 'ogm-rename-pack-'));
  const names = ['gm-core', 'gm-release-version', 'gm-new', 'gm-design-loop'];
  for (const name of names) write(pack, `${name}/SKILL.md`, name === 'gm-new' ? 'gm-old' : name);
  write(pack, 'vendor/kit/frames/SKILL.md', 'frames');
  const version = skillPackVersion(pack, '0.0.0');
  const tgz = execFileSync('tar', ['-czf', '-', '-C', pack, ...names, 'vendor']);
  const server = createServer((req, res) => {
    if (req.url === '/internal/jobs/by-ticket/12/bundle')
      res.end(JSON.stringify({ v: 1, kind, skillPackVersion: version }));
    else if (req.url === `/internal/skills/${encodeURIComponent(version)}.tgz`) res.end(tgz);
    else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const dir = mkdtempSync(join(tmpdir(), 'ogm-rename-ws-'));
    const secret = join(mkdtempSync(join(tmpdir(), 'ogm-rename-secret-')), 'hook-secret');
    writeFileSync(secret, 'fixture secret');
    const child = spawn('bash', ['-c', parse(renderDaemonFiles().hooks).after_create as string], {
      cwd: dir,
      env: {
        PATH: HOOK_PATH,
        HOME: dir,
        THIS_REPOSITORY_URL: game(),
        THIS_BASE_BRANCH: 'main',
        AIUR_HOOK_TICKET_IDENTIFIER: '12',
        OGM_HOOK_SECRET_FILE: secret,
        OGM_INTERNAL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      },
    });
    expect(await new Promise<number | null>((resolve) => child.on('close', resolve))).toBe(0);
    expect(existsSync(join(dir, '.claude/skills/gm-old'))).toBe(false);
    expect(existsSync(join(dir, '.claude/skills/vendor/phaser'))).toBe(false);
    expect(readFileSync(join(dir, '.claude/skills/vendor/kit/frames/SKILL.md'), 'utf8')).toBe('frames');
    for (const parent of ['.claude', '.codex', '.agents'])
      expect(lstatSync(join(dir, parent, 'skills/cameras'), { throwIfNoEntry: false })).toBeUndefined();
    for (const parent of ['.codex', '.agents']) {
      expect(readFileSync(join(dir, parent, 'skills/gm-new/SKILL.md'), 'utf8')).toBe('gm-old');
      expect(lstatSync(join(dir, parent, 'skills/gm-old'), { throwIfNoEntry: false })).toBeUndefined();
      /* A link that the pack did not make is not the hook's to remove. */
      expect(lstatSync(join(dir, parent, 'skills/gm-mine')).isSymbolicLink()).toBe(true);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
