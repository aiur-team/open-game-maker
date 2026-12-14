import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('runs dependency-free sheet layout and cache regressions', () => {
  const path = fileURLToPath(
    new URL('../../../skills/gm-sprite-forge/tests/test_sprite_sheet_std.py', import.meta.url),
  );
  const result = spawnSync('python3', ['-I', path], { encoding: 'utf8' });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
});
