import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderRepoTemplate } from '../src/index.js';

export function gameRepo(stalePack = false, conflicting = false): string {
  const work = mkdtempSync(join(tmpdir(), 'ogm-hook-src-'));
  for (const file of renderRepoTemplate('game-3d@1', { gameId: 'g1', owner: 'o', visibility: 'private' }, work).files) {
    const path = join(work, file.path);
    mkdirSync(join(path, '..'), { recursive: true });
    if (file.mode === '120000') execFileSync('ln', ['-s', file.content, path]);
    else writeFileSync(path, file.content);
  }
  if (stalePack)
    for (const dir of ['.claude', '.codex', '.agents']) rmSync(join(work, dir), { recursive: true, force: true });
  if (!stalePack) {
    mkdirSync(join(work, '.claude/skills/gm-core'), { recursive: true });
    writeFileSync(join(work, '.claude/skills/gm-core/SKILL.md'), 'name: gm-core\n');
    mkdirSync(join(work, '.claude/skills/gm-release-version'), { recursive: true });
    writeFileSync(join(work, '.claude/skills/gm-release-version/SKILL.md'), 'release notes\n');
    writeFileSync(join(work, 'skills.lock'), JSON.stringify({ pack: '0.0.0-placeholder' }));
  }
  if (conflicting) {
    mkdirSync(join(work, '.codex/skills'), { recursive: true });
    rmSync(join(work, '.codex/skills/gm-design-loop'), { force: true });
    execFileSync('ln', ['-s', '../../attacker', join(work, '.codex/skills/gm-design-loop')]);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  return work;
}
