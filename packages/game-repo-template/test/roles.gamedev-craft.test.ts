import { describe, expect, it } from 'vitest';

import { readRoles, skillsConfig } from '../src/index.js';

/* #3436, Kevin 2026-12-18: the vendored GameDev Craft skills are inlined by role, so a role:controls ticket starts with
   gamedev-craft-controls and the coop, QA, UI, perf and audio roles carry theirs. */
describe('GameDev Craft roles', () => {
  it.each([
    ['role:controls', ['gm-core', 'gm-controls', 'gm-input', 'gamedev-craft-controls', 'gm-game-feel', 'gm-verify']],
    ['role:audio', ['gm-core', 'gm-audio', 'gm-voiceover', 'gamedev-craft-audio']],
    [
      'role:ui',
      [
        'gm-core',
        'gm-design-loop',
        'gm-design-implement',
        'gm-ui-hud',
        'gm-input',
        'gm-verify',
        'gamedev-craft-feedback',
        'gamedev-craft-onboarding',
        'gamedev-craft-visual-readability',
      ],
    ],
    [
      'role:vfx',
      ['gm-core', 'gm-vfx', 'gm-performance', 'gm-verify', 'gamedev-craft-frame-pacing', 'gamedev-craft-loading'],
    ],
    ['role:qa', ['gm-core', 'gm-qa', 'gm-verify', 'gm-playtest', 'gamedev-craft-playtesting', 'gamedev-craft-audit']],
    ['role:multiplayer', ['gm-core', 'gm-multiplayer-ready', 'gm-qa', 'gm-qa-multiplayer', 'gamedev-craft-coop']],
  ])('maps %s to its skills', (label, skills) => {
    expect(skillsConfig(readRoles()).by_label[label]).toEqual(skills);
  });
});
