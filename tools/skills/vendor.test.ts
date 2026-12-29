import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const vendor = join(dirname(fileURLToPath(import.meta.url)), '../../skills/vendor');
/** The engine manuals: gm skills whose pages come from these sets, with each set's licence and changes beside them. */
const MANUALS = {
  'gm-phaser': { phaser: 'phaserjs/phaser', gamedev: 'gamedev-skills/awesome-gamedev-agent-skills' },
  'gm-three': { threejs: 'CloudAI-X/threejs-skills', gamedev: 'gamedev-skills/awesome-gamedev-agent-skills' },
} as const;
const SETS = {
  anykit: 'MIT',
  anymachine: 'MIT',
  gamedev: 'Apache-2.0',
  'sprite-forge': 'MIT',
  'video-to-game': 'MIT',
  'sprite-stacking': 'MIT',
  'frontend-design': 'Apache-2.0',
  impeccable: 'Apache-2.0',
  'ce-design-iterator': 'MIT',
  everdred: 'MIT',
  'gamedev-craft': 'MIT',
} as const;
/** Tool sets ship the scripts their gm wrappers run; the engine sets stay text only. */
const TOOL_SETS = ['sprite-forge', 'video-to-game', 'sprite-stacking', 'impeccable', 'anymachine', 'anykit'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const all = walk(vendor);
const rel = (file: string) => relative(vendor, file);
/** The vendored skill files: every markdown file inside a skill directory. */
const skillFiles = all.filter(
  (f) =>
    f.endsWith('.md') &&
    (rel(f).split('/').length > 2 || rel(f) === 'anymachine/SKILL.md' || rel(f) === 'anykit/SKILL.md') &&
    (!rel(f).startsWith('impeccable/') || f.endsWith('/SKILL.md')),
);
const manualPages = Object.keys(MANUALS).flatMap((skill) => walk(join(vendor, '..', skill, 'references')));
const withoutCode = (text: string) => text.replace(/^\s*```[\s\S]*?^\s*```/gmu, '').replace(/`[^`\n]*`/gu, '');
const read = (path: string) => readFileSync(join(vendor, path), 'utf8');

function frontMatter(file: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(file, 'utf8'));
  if (!match) return {};
  /* A SKILL.md holds the stamp under `metadata`, as the open standard asks; its pages hold it at the top. */
  const { metadata, ...head } = parse(match[1]) as Record<string, unknown>;
  const fields = { ...(metadata as Record<string, unknown> | undefined), ...head };
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, String(value)]));
}

interface Lock {
  sets: Record<string, { sha: string; license: string; path: string }>;
}
const lock = JSON.parse(read('skills.lock')) as Lock;

describe('vendored skill sets', () => {
  it('holds the expected skills per set', () => {
    const count = (set: string) =>
      skillFiles.filter((f) => rel(f).startsWith(`${set}/`) && f.endsWith('/SKILL.md')).length;
    expect(Object.keys(SETS).map(count)).toEqual([1, 1, 12, 5, 0, 1, 1, 1, 1, 2, 19]);
  });

  it('gives every file its licence, its pinned source and whether it was modified', () => {
    for (const file of skillFiles) {
      const set = rel(file).split('/')[0] as keyof typeof SETS;
      const meta = frontMatter(file);
      const pin = Object.entries(lock.sets).find(([, s]) => s.path === set);
      expect(meta.license, rel(file)).toBe(SETS[set]);
      expect(meta.source, rel(file)).toMatch(new RegExp(`^${pin?.[0]}@${pin?.[1].sha} \\S+\\.md$`));
      expect(['true', 'false'], rel(file)).toContain(meta.modified);
      if (set === 'gamedev') expect(meta.modified, rel(file)).toBe('true');
    }
  });

  it('lists every modified file in its set CHANGES.md', () => {
    for (const set of Object.keys(SETS)) {
      const changes = read(`${set}/CHANGES.md`);
      for (const file of skillFiles.filter((f) => rel(f).startsWith(`${set}/`) && frontMatter(f).modified === 'true')) {
        expect(changes, rel(file)).toContain(`- ${relative(join(vendor, set), file)}:`);
      }
    }
  });

  it('keeps each upstream licence and notice', () => {
    expect(read('gamedev/LICENSE')).toContain('Apache License');
    expect(read('gamedev/NOTICE')).toContain('Copyright 2026 Abhishek Barali');
    expect(read('sprite-forge/LICENSE')).toContain('Copyright (c) 2026 0x0funky');
    expect(read('video-to-game/LICENSE')).toContain('Copyright (c) 2026 Lovis Odin');
    expect(read('anykit/LICENSE')).toContain('Copyright (c) 2026 Apekshik Panigrahi');
    expect(read('sprite-stacking/LICENSE')).toContain('Copyright (c) 2026 Daniel White');
    expect(read('frontend-design/LICENSE.txt')).toContain('Apache License');
    expect(read('impeccable/LICENSE')).toContain('Apache License');
    expect(read('impeccable/NOTICE')).toContain('pbakaus/impeccable');
    /* Upstream's own NOTICE credits the source of its two platform pages; ours must pass that on. */
    for (const credit of ['reference/ios.md', 'reference/android.md', 'ehmo/platform-design-skills', 'MIT License'])
      expect(read('impeccable/NOTICE')).toContain(credit);
    expect(read('ce-design-iterator/LICENSE')).toContain('Copyright (c) 2025 Kieran Klaassen');
    expect(read('gamedev-craft/LICENSE')).toContain('Copyright (c) 2026 Nemanja Dragun');
  });

  it('pins each set to a full commit in skills.lock', () => {
    expect(Object.keys(lock.sets).sort()).toEqual([
      '0x0funky/agent-sprite-forge',
      'CloudAI-X/threejs-skills',
      'EveryInc/compound-engineering-plugin',
      'anthropics/claude-plugins-official',
      'apekshik/anykit',
      'apekshik/anymachine',
      'danielwh2/sprite-stacking',
      'gamedev-skills/awesome-gamedev-agent-skills',
      'its-everdred/skills',
      'lovisdotio/video-to-game',
      'ndragun92/gamedev-craft',
      'pbakaus/impeccable',
      'phaserjs/phaser',
    ]);
    for (const set of Object.values(lock.sets)) {
      expect(set.sha).toMatch(/^[0-9a-f]{40}$/);
      if (!set.path.startsWith('../')) expect(set.license).toBe(SETS[set.path as keyof typeof SETS]);
      expect(statSync(join(vendor, set.path)).isDirectory()).toBe(true);
    }
  });
});

describe('engine manuals', () => {
  const skills = join(vendor, '..');
  const pages = (skill: string) => manualPages.filter((file) => relative(skills, file).startsWith(`${skill}/`));
  const manuals = Object.entries(MANUALS);

  it('holds every page, each with its licence and pinned source, and lists the modified ones', () => {
    expect(manuals.map(([skill]) => pages(skill).length)).toEqual([40, 17]);
    for (const [skill, sets] of manuals)
      for (const file of pages(skill)) {
        const page = relative(skills, file);
        const meta = frontMatter(file);
        const [set, repo] = Object.entries(sets).find(([, source]) => meta.source?.startsWith(`${source}@`)) ?? [];
        const pin = lock.sets[repo ?? ''];
        expect(pin, page).toBeDefined();
        expect(meta.source, page).toMatch(new RegExp(`^${repo}@${pin?.sha} \\S+\\.md$`));
        expect(meta.license, page).toBe(pin?.license);
        const changes = readFileSync(join(skills, skill, 'licenses', set!, 'CHANGES.md'), 'utf8');
        const listed = changes.includes(`- ${relative(join(skills, skill), file)}:`);
        expect(listed, page).toBe(meta.modified === 'true');
      }
  });

  it('keeps each upstream licence and notice beside the pages', () => {
    const text = (path: string) => readFileSync(join(skills, path), 'utf8');
    expect(text('gm-phaser/licenses/phaser/LICENSE.md')).toContain(
      'Copyright (c) 2026 Richard Davey, Phaser Studio Inc.',
    );
    expect(text('gm-three/licenses/threejs/LICENSE')).toContain('Copyright (c) 2026 CloudAI-X');
    for (const [skill] of manuals)
      for (const file of ['LICENSE', 'NOTICE'])
        expect(text(`${skill}/licenses/gamedev/${file}`)).toBe(read(`gamedev/${file}`));
  });

  it('opens every page from the table, and every link on a page leads somewhere', () => {
    for (const [skill] of manuals) {
      const entry = readFileSync(join(skills, skill, 'SKILL.md'), 'utf8');
      for (const file of pages(skill)) expect(entry).toContain(`](references/${basename(file)})`);
      for (const file of [join(skills, skill, 'SKILL.md'), ...pages(skill)])
        for (const [, target] of withoutCode(readFileSync(file, 'utf8')).matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/gu))
          if (!/^https?:/u.test(target!))
            expect(existsSync(join(dirname(file), target!)), `${relative(skills, file)}: ${target}`).toBe(true);
    }
  });

  it('leads every old skill name to its page', () => {
    const { aliases } = JSON.parse(readFileSync(join(skills, 'gm-core/references/aliases.json'), 'utf8')) as {
      aliases: Record<string, { skill: string; page?: string }>;
    };
    const upstream = manualPages
      .map((file) => ({ file: relative(skills, file), source: frontMatter(file).source! }))
      .filter(({ source }) => source.endsWith('/SKILL.md'));
    expect(upstream).toHaveLength(44);
    for (const { file, source } of upstream) {
      const { skill, page } = aliases[source.split('/').at(-2)!] ?? {};
      expect(`${skill}/${page}`, source).toBe(file);
    }
  });
});

/*
 * Worker skill roots (`.claude/skills`, `.codex/skills`) list only top-level `skills/<name>/` directories, so a vendored
 * skill a worker must load by name needs a top-level link to its one vendored copy (#2080, the game UI bake-off arms).
 */
describe('vendored skills loaded by name', () => {
  it.each([
    ['frontend-design', 'frontend-design/frontend-design'],
    ['ce-design-iterator', 'ce-design-iterator/ce-design-iterator'],
    ['research-spike', 'everdred/research-spike'],
    ['build-order', 'everdred/build-order'],
    ...[
      'audio',
      'audit',
      'controls',
      'coop',
      'feedback',
      'frame-pacing',
      'loading',
      'onboarding',
      'playtesting',
      'visual-readability',
    ].map((skill) => [`gamedev-craft-${skill}`, `gamedev-craft/gamedev-craft-${skill}`]),
  ])('links skills/%s to its vendored copy', (name, target) => {
    const link = join(vendor, '..', name);
    expect(lstatSync(link).isSymbolicLink(), name).toBe(true);
    expect(realpathSync(link)).toBe(realpathSync(join(vendor, target)));
    expect(frontMatter(join(link, 'SKILL.md')).name).toBe(name);
  });

  it('adapts ce-design-iterator to gm captures and parity, keeping the N-round loop', () => {
    const skill = read('ce-design-iterator/ce-design-iterator/SKILL.md');
    expect(skill).toContain('gm look shell --dist');
    expect(skill).toContain('gm design parity --game');
    expect(skill).toContain('default: 10');
    expect(skill).not.toContain('agent-browser');
  });
});

describe('impeccable worker launcher', () => {
  it('fails without a preinstalled engine and refuses live mode', () => {
    const launcher = join(vendor, 'impeccable/impeccable/scripts/impeccable');
    const env = { IMPECCABLE_BIN: '/nonexistent/impeccable' };
    const missing = spawnSync('sh', [launcher, 'context'], { env, encoding: 'utf8' });
    expect(missing.status).toBe(127);
    expect(missing.stderr).toContain('preinstalled IMPECCABLE_BIN unavailable');
    const settings = spawnSync('sh', [launcher], { env: { IMPECCABLE_BIN: '/usr/bin/env' }, encoding: 'utf8' });
    expect(settings.stdout).toContain('IMPECCABLE_NO_TELEMETRY=1');
    expect(settings.stdout).toContain('IMPECCABLE_ACCOUNT_URL=http://127.0.0.1:9');
    expect(settings.stdout).toContain('IMPECCABLE_UPDATE_HOST=http://127.0.0.1:9');
    expect(settings.stdout).not.toContain('IMPECCABLE_API_URL=');
    expect(settings.stdout).not.toContain('IMPECCABLE_CARD_BASE=');
    expect(settings.stdout).toContain('IMPECCABLE_NO_UPDATE_CHECK=1');
    for (const command of ['live', 'live-server', 'generate', 'login', 'health']) {
      const result = spawnSync('sh', [launcher, command], { env: { IMPECCABLE_BIN: '/bin/true' }, encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('not available to workers');
    }
  });
});

describe('vendored text runs nothing', () => {
  it('holds no scripts outside the tool sets and no executables anywhere', () => {
    const inToolSet = (f: string) => TOOL_SETS.includes(rel(f).split('/')[0]);
    const runnable = all.filter((f) => !inToolSet(f) && /\.(sh|py|js|mjs|cjs|ts)$/.test(f));
    expect(runnable.map(rel)).toEqual([]);
    expect(all.filter((f) => !rel(f).startsWith('impeccable/') && (statSync(f).mode & 0o111) !== 0).map(rel)).toEqual(
      [],
    );
  });

  // Kevin, 2026-11-21: fal is allowed for the 3D bake-off arms, capped at 9 USD across every call. The cap lives in one
  // ledger (gm-sprite-forge/scripts/fal3d.py), so no vendored 3D script may call fal or hold a key itself: upstream fal
  // clients would spend outside the ledger. Only the guides that describe the fal arms are vendored. (Sprite Forge's
  // media router reads FAL_KEY from the environment; no fal key is ever exported there.)
  it('vendors fal guides but no fal client outside the ledgered one', () => {
    const v2g = all.filter((f) => rel(f).startsWith('video-to-game/')).map(rel);
    expect(v2g.filter((f) => /fal|SKILL\.md|record_play|templates\//.test(f))).toEqual([
      'video-to-game/references/fal-assets.md',
    ]);
    for (const f of v2g.filter((f) => f.endsWith('.py'))) expect(read(f), f).not.toMatch(/\bfal\b|https?:\/\//);
    const sets = /^(anykit|anymachine|video-to-game)\//;
    for (const f of all.filter((f) => sets.test(rel(f)) && /\.(py|mjs|js|sh)$/.test(f)).map(rel))
      expect(read(f), f).not.toMatch(/queue\.fal\.run|fal_client|FAL_KEY|@fal-ai\//);
    for (const guide of ['video-to-game/references/fal-assets.md', 'anykit/SKILL.md', 'anymachine/SKILL.md'])
      expect(read(guide), guide).toContain('gm-sprite-forge/scripts/fal3d.py');
  });

  it('fetches nothing from the network in code blocks', () => {
    const hits: string[] = [];
    for (const file of [...skillFiles, ...manualPages]) {
      let inCode = false;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          /* An XML namespace (`xmlns="http://www.w3.org/2000/svg"`) is a name, not a fetch. */
          const fetched = line.replace(/xmlns(?::\w+)?="http:\/\/www\.w3\.org\/[^"]*"/g, '');
          if (/^\s*```/.test(line)) inCode = !inCode;
          else if (inCode && /https?:\/\//.test(fetched) && !/\/\/ reference:.*https?:\/\//.test(fetched)) {
            hits.push(`${rel(file)}:${index + 1}`);
          }
          if (/jsdelivr|unpkg/.test(line)) hits.push(`${rel(file)}:${index + 1} cdn`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('has no GDScript, Python or C# left in the gamedev adaptations', () => {
    const fences = skillFiles
      .concat(manualPages)
      .filter((f) => frontMatter(f).source?.startsWith('gamedev-skills/'))
      .flatMap((f) =>
        (readFileSync(f, 'utf8').match(/^\s*```\s*\w+/gm) ?? []).map((fence) => `${rel(f)} ${fence.trim()}`),
      );
    expect(fences.filter((f) => /```(gdscript|gd|python|py|csharp|cs|c#|js|javascript|html)$/.test(f))).toEqual([]);
  });
});

/* Workers read the vendored text beside ours, so where a gm page owns the rule the vendored one links to it (#4683). */
describe('vendored text against the gm skills', () => {
  it.each([
    ['gamedev/game-feel/references/feedback-recipes.md', 'setTintFill', 'gm-game-feel/references/feedback-tiers.md'],
    ['gamedev/game-feel/SKILL.md', 'stopMs: 50', 'gm-game-feel/references/feedback-tiers.md'],
    ['gamedev/platformer/SKILL.md', '0.08–0.12 s', 'gm-game-feel/references/controls-feel.md'],
    ['gamedev/platformer/references/feel-tuning.md', '0.05–0.15 s', 'gm-game-feel/references/controls-feel.md'],
    ['gamedev/audio-design/SKILL.md', '-12 dB', 'gm-audio/references/mix-levels.md'],
    [
      'gamedev/physics-tuning/references/timestep-and-ccd.md',
      'MAX_STEPS = 5',
      'gm-performance/references/loop-pool-warmup.md',
    ],
    ['gamedev/input-systems/SKILL.md', 'switch glyphs', 'gm-input/references/prompts-and-access.md'],
    ['gamedev-craft/gamedev-craft-frame-pacing/SKILL.md', 'climb back', 'gm-performance/SKILL.md'],
  ])('%s drops "%s" for a link to %s', (file, contradiction, owner) => {
    expect(read(file)).not.toContain(contradiction);
    expect(read(file)).toContain(owner);
    expect(existsSync(join(vendor, '..', owner))).toBe(true);
  });
});
