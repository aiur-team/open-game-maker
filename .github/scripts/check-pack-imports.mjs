// Fails when core needs a pack adapter (#4394). An adapter belongs to the instance or the game that owns the pack, so
// core must install, build and test without one: general grid code is `@gm/sdk/iso`, a pack's facts come from the game.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PACK = String.raw`(?:@gm/pack-|(?:[^'"\x60\n]*/)?pack-adapters/)[^'"\x60\n]*`;
const CALL = String.raw`(?:import|require|(?:import\.meta|require)\.resolve|vi\.\w+)(?:<[^>\n]*>)?\s*\(\s*(?:/\*.*?\*/\s*)?`;
const IMPORT = new RegExp(String.raw`(?:\b(?:from|import)\s*|\b${CALL})['"\x60](${PACK})['"\x60]`, 'gu');
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** The pack adapters one file of core needs: imports in code, dependencies, scripts and references in its settings. */
export function packImports(path, text) {
  if (/(?:^|\/)package\.json$/u.test(path)) {
    const manifest = JSON.parse(text);
    const needs = SECTIONS.flatMap((section) => Object.entries(manifest[section] ?? {}).flat());
    const commands = Object.values(manifest.scripts ?? {}).flatMap((script) => script.split(/\s+/u));
    return [...needs, ...commands].flatMap((text) => text.match(/@gm\/pack-[a-z0-9-]+/u) ?? []);
  }
  if (/(?:^|\/)tsconfig[^/]*\.json$/u.test(path)) return text.match(/[^"\s]*pack-adapters\/[^"\s]*/gu) ?? [];
  if (!/\.[cm]?[jt]sx?$/u.test(path)) return [];
  return [...text.matchAll(IMPORT)].map(([, name]) => name);
}

function main() {
  const { stdout, status } = spawnSync(
    'git',
    ['ls-files', '-z', '--', 'apps', 'packages', 'services', 'skills', 'scripts', ':!packages/pack-adapters', ':(exclude,glob)**/test/fixtures/**'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (status !== 0) throw new Error('git ls-files failed');
  const found = stdout
    .split('\0')
    .filter((path) => /\.(?:[cm]?[jt]sx?|json)$/u.test(path))
    .flatMap((path) => packImports(path, readFileSync(path, 'utf8')).map((name) => `${path}: ${name}`));
  if (!found.length) return;
  console.error(`Core may not import a pack adapter; use @gm/sdk/iso or facts the game supplies:\n  ${found.join('\n  ')}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
