import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readSkillAliases } from '@ogm/game-repo-template';
import { expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = (...paths: string[]) =>
  execFileSync('git', ['ls-files', '--', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path !== '' && existsSync(join(ROOT, path)));
const FAMILY = 'core qa verify playtest dream-loop 3d trailer research build-order new-game editor controls import-game'
  .split(' ')
  .map((name) => `gm-${name}`);
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/* #4684: an old name in a page or a tool sends a worker to a skill that is gone. Only the alias table keeps them.
   A name without "gm-" ("scenes", "build-order") is also a plain word or a page's own title, so it counts only as a path. */
it('leaves no removed skill name outside the alias table', () => {
  const names = Object.keys(readSkillAliases(join(ROOT, 'skills')));
  expect(names).toEqual(expect.arrayContaining(['gm-qa-reach', 'build-order', 'threejs-lighting']));
  const own = names.filter((name) => name.startsWith('gm-'));
  const old = new RegExp(
    `(?<![\\w@/-])(${own.join('|')})(?![\\w-])|(skills|vendor/[\\w-]+)/(${names.join('|')})(?![\\w-])`,
  );
  const pages = tracked('skills', 'services/*/src', 'packages/*/src', 'ops', 'docs/layers.md', 'docs/reference');
  const hits = pages
    .filter(
      (path) => path !== 'skills/gm-core/references/aliases.json' && /(?<!\.test)\.(md|ts|mjs|json|sh)$/.test(path),
    )
    .filter((path) => old.test(read(path).replace(/^\s*(description|source):.*$/gm, '')));
  expect(hits).toEqual([]);
});

/* The pages this change moved or linked: each link still opens a page. */
it('links only to pages that exist', () => {
  const broken = tracked(...FAMILY.map((name) => `skills/${name}/*.md`)).flatMap((path) =>
    [...read(path).matchAll(/\]\((?!https?:|#|<)([^)\s#]+\.md)(?:#[^)]*)?\)/g)]
      .map((match) => match[1]!)
      .filter((target) => !existsSync(join(ROOT, dirname(path), target)))
      .map((target) => `${path}: ${target}`),
  );
  expect(broken).toEqual([]);
});
