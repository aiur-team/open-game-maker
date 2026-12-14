import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const emptyRoot = () => mkdtempSync(join(tmpdir(), 'ogm-template-root-'));

it('changes the skill pack version when the required release skill changes', async () => {
  const { skillPack } = await import('../src/skills.js');
  const root = emptyRoot();
  mkdirSync(join(root, 'skills/gm-core'), { recursive: true });
  mkdirSync(join(root, 'packages/gm-cli'), { recursive: true });
  writeFileSync(join(root, 'packages/gm-cli/package.json'), JSON.stringify({ version: '0.0.0' }));
  writeFileSync(join(root, 'skills/gm-core/SKILL.md'), '<!-- preferences:start --><!-- preferences:end -->');
  const before = skillPack(root).version;
  mkdirSync(join(root, 'skills/gm-release-version'), { recursive: true });
  writeFileSync(join(root, 'skills/gm-release-version/SKILL.md'), 'Classify the release');
  expect(skillPack(root).version).not.toBe(before);
});
