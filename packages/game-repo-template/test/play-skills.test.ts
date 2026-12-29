import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseRoles, readRoles, readSkillAliases, skillsConfig } from '../src/index.js';
import { WORKSPACE_ROOT } from '../src/files.js';

const SKILLS = join(WORKSPACE_ROOT, 'skills');

/* What #4683 folded into our own skills. Open tickets and games on an older core still say these names. */
const VENDORED = [
  'audio-design',
  'camera-systems',
  'game-feel',
  'game-jam',
  'game-ui-ux',
  'input-systems',
  'level-design',
  'physics-tuning',
  'platformer',
  'procedural-gen',
  'prototype-fast',
  'save-systems',
];
const CRAFT = [
  'audio',
  'audit',
  'character-animation',
  'controls',
  'coop',
  'director',
  'encounters',
  'feedback',
  'frame-pacing',
  'level-design',
  'loading',
  'loot',
  'movement',
  'onboarding',
  'playtesting',
  'recovery',
  'shipping',
  'vertical-slice',
  'visual-readability',
].map((name) => `gamedev-craft-${name}`);
const OURS = ['gm-controls', 'gm-genre-platformer', 'gm-editor-tuning'];

function pages(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : pages(path);
    return entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
  });
}
const ownPages = readdirSync(SKILLS)
  .filter((name) => name.startsWith('gm-'))
  .flatMap((name) => pages(join(SKILLS, name)));
/* The skills that took something over. */
const FAMILY =
  /^gm-(audio|combat|core|editor|game-feel|input|level-design|multiplayer-ready|new-game|performance|play|playtest|progression|qa|sprite-animation|tunables|ui-hud|verify)\//;
const name = (file: string) => relative(SKILLS, file);
const familyPages = ownPages.filter((file) => FAMILY.test(name(file)));

describe('the play skills after the merge', () => {
  it('still resolves every old name, in a role row too', () => {
    const aliases = readSkillAliases();
    const missing = [...VENDORED, ...CRAFT, ...OURS].filter((old) => !(old in aliases));
    expect(missing).toEqual([]);
    const [role] = parseRoles('| `role:qa` | play | gm-core, gm-controls, gamedev-craft-audit |', aliases);
    expect(role!.skills).toEqual(['gm-core', 'gm-input', 'gm-playtest']);
  });

  it('names no old skill outside the table', () => {
    const old = new RegExp(
      `\\b(?:${OURS.join('|')})\\b|gamedev-craft-[a-z]|vendor/gamedev-craft|vendor/gamedev/(?:${VENDORED.join('|')})\\b`,
    );
    const files = [
      ...ownPages,
      ...pages(join(WORKSPACE_ROOT, 'docs/reference')),
      join(SKILLS, 'CAPABILITIES.md'),
      join(SKILLS, 'vendor/README.md'),
      join(WORKSPACE_ROOT, 'packages/sdk/README.md'),
      join(WORKSPACE_ROOT, 'packages/game-repo-template/templates/prompt.md.liquid'),
    ];
    expect(files.filter((file) => old.test(readFileSync(file, 'utf8'))).map(name)).toEqual([]);
    for (const skills of Object.values(skillsConfig(readRoles()).by_label))
      expect(skills.filter((skill) => old.test(skill))).toEqual([]);
  });

  it('keeps gm-play a list of symptoms: short, and only skills that exist', () => {
    const text = readFileSync(join(SKILLS, 'gm-play/SKILL.md'), 'utf8');
    expect(text.split(/\s+/).filter(Boolean).length).toBeLessThan(300);
    const named = [...new Set([...text.matchAll(/`(gm-[a-z0-9-]+)`/g)].map((match) => match[1]!))];
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((skill) => !existsSync(join(SKILLS, skill, 'SKILL.md')))).toEqual([]);
  });

  it('links only pages that exist', () => {
    const broken = familyPages.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\]\((\.{0,2}[\w./-]+\.(?:md|txt))(?:#[^)]*)?\)/g)]
        .filter((match) => !existsSync(join(dirname(file), match[1]!)))
        .map((match) => `${name(file)}: ${match[1]}`),
    );
    expect(broken).toEqual([]);
  });

  it('keeps the licence of what was rewritten', () => {
    const licence = readFileSync(join(SKILLS, 'gm-core/references/licenses/gamedev-craft.txt'), 'utf8');
    expect(licence).toContain('Copyright (c) 2026 Nemanja Dragun');
    expect(licence).toContain('Permission is hereby granted');
    const unnamed = ownPages.filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes('ndragun92/gamedev-craft@') && !text.includes('licenses/gamedev-craft.txt');
    });
    expect(unnamed.map(name)).toEqual([]);
    const changes = readFileSync(join(SKILLS, 'vendor/gamedev/CHANGES.md'), 'utf8');
    for (const old of VENDORED) expect(changes).toContain(`\`${old}\``);
  });
});
