import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { skillPackVersion } from '../src/skills.js';

function write(root: string, path: string, content: string): void {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
}

function pack(): string {
  const root = mkdtempSync(join(tmpdir(), 'gm-pack-version-'));
  write(root, 'gm-core/SKILL.md', 'core');
  write(root, 'gm-core/references/roles.md', 'roles');
  write(root, 'gm-qa/SKILL.md', 'qa');
  write(root, 'vendor/phaser/cameras/SKILL.md', 'cameras');
  return root;
}

const changed = (change: (root: string) => void): boolean => {
  const root = pack();
  const before = skillPackVersion(root, '1');
  change(root);
  return skillPackVersion(root, '1') !== before;
};

describe('the pack version follows every skill in the pack', () => {
  it.each<[string, (root: string) => void]>([
    ['a renamed skill', (root) => renameSync(join(root, 'gm-qa'), join(root, 'gm-check'))],
    ['a changed skill', (root) => write(root, 'gm-qa/SKILL.md', 'qa again')],
    ['a changed page', (root) => write(root, 'gm-core/references/roles.md', 'other roles')],
    ['an added skill', (root) => write(root, 'gm-new/SKILL.md', 'new')],
    ['a removed skill', (root) => rmSync(join(root, 'gm-qa'), { recursive: true })],
    ['a changed vendored skill', (root) => write(root, 'vendor/phaser/cameras/SKILL.md', 'views')],
    [
      'text moved from one file to the next',
      (root) => {
        write(root, 'gm-core/SKILL.md', 'cor');
        write(root, 'gm-core/references/roles.md', 'eroles');
      },
    ],
  ])('%s gives a new version', (_name, change) => {
    expect(changed(change)).toBe(true);
  });

  it('is the same for a copy, and for a checkout that was installed and built', () => {
    const root = pack();
    const copy = mkdtempSync(join(tmpdir(), 'gm-pack-copy-'));
    cpSync(root, copy, { recursive: true });
    write(copy, 'gm-core/dist/index.js', 'built');
    write(copy, 'gm-core/tsconfig.tsbuildinfo', 'built');
    write(copy, 'gm-core/node_modules/.bin/vitest', 'installed');
    write(copy, 'gm-core/scripts/__pycache__/tool.pyc', 'compiled');
    expect(skillPackVersion(copy, '1')).toBe(skillPackVersion(root, '1'));
  });
});
