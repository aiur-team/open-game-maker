// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { BASELINE, card, scan, tally } from '../tools/ui-lint.mjs';

/* Kevin 2026-12-11: a card shipped an entirely different UI style because nothing stopped a worker writing its own.
 * These tests pin the gate that stops it: a screen that styles its own glass fails CI, the library may. */

const tool = join(dirname(fileURLToPath(import.meta.url)), '../tools/ui-lint.mjs');

function repo(files: Record<string, string>, baseline: unknown = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-ui-lint-'));
  for (const [file, text] of Object.entries({ ...files, [BASELINE]: JSON.stringify(baseline) })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@example.test', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@example.test', '-c', 'user.name=t', 'commit', '-qm', 'base');
  return root;
}

function lint(root: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [tool, '--root', root, ...args], { encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

const glassRecipe =
  '.x {\n  color: #fff;\n  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);\n  backdrop-filter: blur(8px);\n}\n';

describe('UI library gate', () => {
  it('flags a screen that writes its own glass recipe and its own button, but not the library', () => {
    const root = repo({
      'apps/web/src/routes/Screen.css': glassRecipe,
      'apps/web/src/routes/Screen.tsx': 'export const S = () => <button className="mine">Go</button>;\n',
      'apps/web/src/components/glass/glass.css': glassRecipe,
      'packages/host/src/components/glass/text-entry.ts': "const button = document.createElement('button');\n",
      'packages/host/src/overlay.ts': "const css = '.orb { backdrop-filter: blur(4px); }';\n",
      'apps/web/src/routes/Ok.css': '.y {\n  box-shadow: none;\n  color: var(--text);\n  display: grid;\n}\n',
      'apps/web/src/routes/Notes.tsx':
        '/* moved in core #2423 */\n// see #1592\nexport const N = () => <a href="/settings/tools/ui#buttons">x</a>; // #fff\n',
    });
    expect(tally(scan(root))).toEqual({
      'apps/web/src/routes/Screen.css': { 'backdrop-filter': 1, 'box-shadow': 1, 'raw-colour': 2 },
      'apps/web/src/routes/Screen.tsx': { 'own-button': 1 },
      'packages/host/src/overlay.ts': { 'backdrop-filter': 1 },
    });
  });

  it('passes existing violations held in the baseline and fails one new one', () => {
    const files = { 'apps/web/src/routes/Screen.css': glassRecipe };
    const root = repo(files, {
      'apps/web/src/routes/Screen.css': { 'backdrop-filter': 1, 'box-shadow': 1, 'raw-colour': 2 },
    });
    expect(lint(root).code).toBe(0);

    writeFileSync(join(root, 'apps/web/src/routes/Screen.css'), `${glassRecipe}.z { border: 1px solid #333; }\n`);
    const result = lint(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain('apps/web/src/routes/Screen.css: raw colour');
    expect(result.out).toContain('lines 2, 3, 6');
  });

  it('only ever lowers the baseline, and refuses a baseline that grew since the base', () => {
    const root = repo(
      { 'apps/web/src/routes/Screen.css': '.x { color: #fff; }\n' },
      {
        'apps/web/src/routes/Screen.css': { 'raw-colour': 3 },
        'apps/web/src/routes/Gone.css': { 'box-shadow': 2 },
      },
    );
    expect(lint(root, '--update').code).toBe(0);
    expect(JSON.parse(readFileSync(join(root, BASELINE), 'utf8'))).toEqual({
      'apps/web/src/routes/Screen.css': { 'raw-colour': 1 },
    });

    writeFileSync(join(root, BASELINE), JSON.stringify({ 'apps/web/src/routes/Screen.css': { 'raw-colour': 5 } }));
    const result = lint(root, '--base', 'HEAD');
    expect(result.code).toBe(1);
    expect(result.out).toContain('the baseline may only shrink');
  });

  it('preserves a baseline shrink across superseded main runs', () => {
    const file = 'apps/web/src/routes/Screen.css';
    const root = repo({ [file]: '.x { color: #fff; }\n' }, { [file]: { 'raw-colour': 1 } });
    const git = (...args: string[]) => {
      const result = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(result.status, result.stderr).toBe(0);
    };

    writeFileSync(join(root, file), '.x { color: var(--text); }\n');
    writeFileSync(join(root, BASELINE), '{}\n');
    git('commit', '-qam', 'shrink baseline');
    git('revert', '--no-edit', 'HEAD');
    git('commit', '-qm', 'unrelated push', '--allow-empty');

    for (const since of ['HEAD~3', '']) {
      const result = lint(root, '--base', 'HEAD^', '--baseline-since', since);
      expect(result.code).toBe(1);
      expect(result.out).toContain('the baseline may only shrink');
    }

    git('revert', '--no-edit', 'HEAD^');
    expect(lint(root, '--base', 'HEAD^', '--baseline-since', 'HEAD~4').code).toBe(0);
  });

  it('summarises a change for its review card: components used and styles added outside the library', () => {
    const root = repo({ 'apps/web/src/routes/Screen.tsx': 'export const S = () => null;\n' });
    writeFileSync(
      join(root, 'apps/web/src/routes/Screen.tsx'),
      'export const S = () => (\n  <GlassPane>\n    <GlassButton>Go</GlassButton>\n    <div style={{ color: "#f00" }} />\n  </GlassPane>\n);\n',
    );
    expect(card(root, 'HEAD')).toEqual({
      components: ['GlassButton', 'GlassPane'],
      outside_library: [{ file: 'apps/web/src/routes/Screen.tsx', line: 4, rule: 'raw-colour' }],
    });
  });
});

describe('UI library gate: Play and Resume', () => {
  it('fails a button whose visible label is the word Play or Resume, not an aria-label', () => {
    const word = (tag: string) => `export const A = () => <${tag}>\n  Play\n</${tag}>;\n`;
    const root = repo({
      'apps/web/src/a.tsx': `${word('GlassButton')}export const B = () => <GlassButton>Resume</GlassButton>;\n`,
      'apps/web/src/b.tsx': 'export const C = () => <GlassPlayButton wide label="Play" />;\n',
      'apps/web/src/ok.tsx':
        'export const D = () => <GlassButton aria-label="Play"><GlassPlayIcon /></GlassButton>;\nexport const E = () => <b>Play as guest</b>;\n',
    });
    const rules = tally(scan(root));
    expect(rules['apps/web/src/a.tsx']).toEqual({ 'play-word': 2 });
    expect(rules['apps/web/src/b.tsx']).toEqual({ 'play-word': 1 });
    expect(rules['apps/web/src/ok.tsx']).toBeUndefined();
  });
});
