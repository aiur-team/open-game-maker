import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { skillPack, skillPackVersion } from '../src/skills.js';

it('changes the skill pack version when the game-owned asset guidance changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-skill-policy-'));
  mkdirSync(join(root, 'gm-core'), { recursive: true });
  const file = join(root, 'gm-core/SKILL.md');
  writeFileSync(file, '<!-- preferences:start -->same<!-- preferences:end -->');
  const before = skillPackVersion(root, '1');
  writeFileSync(
    file,
    '<!-- preferences:start -->same<!-- preferences:end -->\n<!-- game-owned-assets:start -->policy<!-- game-owned-assets:end -->',
  );
  expect(skillPackVersion(root, '1')).not.toBe(before);
});

it('versions relocated creator preferences and later edits to the reference', () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-skill-preferences-'));
  const core = join(root, 'gm-core');
  mkdirSync(join(core, 'references'), { recursive: true });
  const skill = join(core, 'SKILL.md');
  const reference = join(core, 'references', 'creator-preferences.md');
  const section = '<!-- preferences:start -->original<!-- preferences:end -->';
  writeFileSync(skill, section);
  const legacyVersion = skillPackVersion(root, '1');

  writeFileSync(skill, 'See [creator preferences](references/creator-preferences.md).');
  writeFileSync(reference, section);
  const referenceVersion = skillPackVersion(root, '1');
  expect(referenceVersion).not.toBe(legacyVersion);

  writeFileSync(reference, section.replace('original', 'updated'));
  expect(skillPackVersion(root, '1')).not.toBe(referenceVersion);
});

it('ships the game-owned asset reference linked by the asset skill', () => {
  const files = new Map(skillPack().files.map(({ path, content }) => [path, content]));
  expect(files.get('gm-assets/SKILL.md')).toContain('references/game-owned-assets.md');
  expect(files.get('gm-assets/references/game-owned-assets.md')).toContain('gm assets inventory');
});
