import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { tempDir } from './helpers.js';

export function write(root: string, path: string, body: string): void {
  const file = join(root, path);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, body);
}

export function makeSource(dependencies: Record<string, string> = {}): { cwd: string; pack: string } {
  const cwd = tempDir('gm-new-source-');
  write(cwd, 'package.json', '{"private":true,"gameMaker":{"instance":true}}\n');
  write(cwd, 'pnpm-workspace.yaml', "packages:\n  - 'games/*'\n  - 'packages/*'\n");
  write(cwd, 'games/README.md', '# Games\n');
  write(cwd, 'packages/README.md', '# Packages\n');
  write(
    cwd,
    'templates/game-2d/package.json',
    `${JSON.stringify({ name: 'fixture-game', private: true, dependencies }, null, 2)}\n`,
  );
  write(cwd, 'templates/game-2d/index.html', '<canvas></canvas>\n');
  write(cwd, 'templates/game-2d/src/main.ts', 'export const booted = true;\n');
  write(
    cwd,
    'templates/game-2d/tsconfig.json',
    '{"references":[{"path":"../../packages/contracts"},{"path":"../../packages/sdk"}]}\n',
  );
  const pack = join(cwd, 'pack');
  write(pack, 'gm-core/SKILL.md', '---\nname: gm-core\n---\ncore\n');
  write(pack, 'gm-build/SKILL.md', '---\nname: gm-build\n---\nbuild\n');
  write(pack, 'gm-set-smallscaleint/SKILL.md', '---\nname: gm-set-smallscaleint\n---\nset\n');
  write(pack, 'gm-set-kaykit/SKILL.md', '---\nname: gm-set-kaykit\n---\nset\n');
  write(pack, 'vendor/skills.lock', '{"v":1,"sets":{}}\n');
  write(
    cwd,
    'packages/pack-adapters/smallscaleint/package.json',
    '{"name":"@gm/pack-smallscaleint","version":"1.2.3"}\n',
  );
  return { cwd, pack };
}
