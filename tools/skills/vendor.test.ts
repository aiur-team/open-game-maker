import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const vendor = join(dirname(fileURLToPath(import.meta.url)), '../../skills/vendor');
const SETS = {
  anykit: 'MIT',
  anymachine: 'MIT',
  phaser: 'MIT',
  threejs: 'MIT',
  gamedev: 'Apache-2.0',
  'sprite-forge': 'MIT',
  'video-to-game': 'MIT',
  'sprite-stacking': 'MIT',
  impeccable: 'Apache-2.0',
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
  // clients would spend outside the ledger. Only the guides that describe the fal arms are vendored.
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
    for (const file of skillFiles) {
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
      .filter((f) => rel(f).startsWith('gamedev/'))
      .flatMap((f) =>
        (readFileSync(f, 'utf8').match(/^\s*```\s*\w+/gm) ?? []).map((fence) => `${rel(f)} ${fence.trim()}`),
      );
    expect(fences.filter((f) => /```(gdscript|gd|python|py|csharp|cs|c#|js|javascript|html)$/.test(f))).toEqual([]);
  });
});
