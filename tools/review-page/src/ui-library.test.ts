import { expect, it } from 'vitest';

import { uiLibraryUse } from './ui-library.js';

const barrel = 'apps/web/src/components/glass/index.ts';
const exports = "export { AssetTile, EditorPicker, GlassButton, GlassOrb, GlassPane } from './Glass';";
const fixture = (file: string, source: string) =>
  [
    'diff --git a/' + file + ' b/' + file,
    '+++ b/' + file,
    `@@ -0,0 +1,${source.split('\n').length} @@`,
    ...source.split('\n').map((line) => '+' + line),
  ].join('\n');

function summarize(files: Record<string, string>) {
  return uiLibraryUse(
    Object.entries(files)
      .map(([file, source]) => fixture(file, source))
      .join('\n'),
    (file) => files[file] ?? (file === barrel ? exports : ''),
  );
}

it('lists catalogue imports used by added JSX and flags styles that the gate checks', () => {
  expect(
    summarize({
      'apps/web/src/routes/shop/Shop.tsx': [
        "import { AssetTile, EditorPicker, GlassButton as Buy } from '../../components/glass';",
        "import * as Glass from '../../components/glass';",
        "import { GlassPane } from './local';",
        '<Buy><GlassOrb /><AssetTile /><EditorPicker /><Glass.GlassOrb /><GlassPane /></Buy>',
      ].join('\n'),
      'apps/web/src/routes/shop/shop.css': [
        '.shop { display: grid; gap: var(--gap); } /* core #2424 */',
        '.shop-card { box-shadow: 0 2px 8px var(--shade); }',
      ].join('\n'),
      'apps/web/src/components/glass/glass.css': '.glass-new { backdrop-filter: var(--glass); }',
      'apps/web/src/a.css': '.a { border-radius: 12px; }\n.b { color: oklch(70% 0.1 200); }',
      'apps/web/src/b.tsx': 'style={{ borderRadius: 4 }}\nstyle={{ color: "lab(60% 20 30)" }}',
    }),
  ).toEqual({
    used: ['AssetTile', 'EditorPicker', 'GlassButton', 'GlassOrb'],
    outside: ['apps/web/src/a.css', 'apps/web/src/b.tsx', 'apps/web/src/routes/shop/shop.css'],
    available: true,
  });
  expect(summarize({ 'apps/web/src/a.tsx': '<button className="x">' }).outside).toEqual(['apps/web/src/a.tsx']);
});

it('credits a migrated library import when its JSX usage remains unchanged', () => {
  const file = 'apps/web/src/Panel.tsx';
  const head = [
    "import { GlassButton as Buy } from './components/glass';",
    "import { GlassPane } from './components/glass';",
    'export const Panel = () => <GlassPane><Buy /></GlassPane>;',
  ];
  const patch = [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1,3 +1,3 @@',
    "-import { GlassButton as Buy } from './local';",
    `+${head[0]}`,
    ` ${head[1]}`,
    ` ${head[2]}`,
  ].join('\n');

  expect(uiLibraryUse(patch, (path) => (path === file ? head.join('\n') : exports)).used).toEqual(['GlassButton']);
});

it('credits a library opening tag when only a multiline JSX prop changes', () => {
  const file = 'apps/web/src/Panel.tsx';
  const head = [
    "import * as Glass from './components/glass';",
    'export const Panel = () => (',
    '  <Glass.GlassButton',
    '    onClick={() => undefined}',
    '    tone="go"',
    '  >',
    '    Continue',
    '  </Glass.GlassButton>',
    ');',
  ];
  const patch = [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -2,7 +2,7 @@',
    ...head.slice(1, 4).map((line) => ` ${line}`),
    '-    tone="glass"',
    `+${head[4]}`,
    ...head.slice(5, 8).map((line) => ` ${line}`),
  ].join('\n');

  expect(uiLibraryUse(patch, (path) => (path === file ? head.join('\n') : exports)).used).toEqual(['GlassButton']);
});

it('ignores source inside multiline block and HTML comments', () => {
  expect(
    summarize({
      'apps/web/src/commented.tsx': [
        "import { GlassButton } from './components/glass';",
        '{/*',
        '<GlassButton />',
        '<button className="example">',
        '*/}',
      ].join('\n'),
      'apps/site/factory/example.html': '<!--\n<button class="example">\n-->',
    }),
  ).toEqual({ used: [], outside: [], available: true });
});

it('recognizes catalogue exports introduced by the same PR', () => {
  expect(
    summarize({
      'apps/web/src/Panel.tsx': [
        "import { GlassTeaser, GlassThumbnail, NotCatalogue } from './components/glass';",
        'export const Panel = () => <GlassTeaser><GlassThumbnail /><NotCatalogue /></GlassTeaser>;',
      ].join('\n'),
      [barrel]: [
        "export { GlassTeaser } from './GlassTeaser';",
        "export { Preview as GlassThumbnail, type GlassProps } from './Glass';",
      ].join('\n'),
    }),
  ).toEqual({ used: ['GlassTeaser', 'GlassThumbnail'], outside: [], available: true });
  expect(summarize({ 'apps/web/src/Other.tsx': '<GlassTeaser />' }).used).toEqual([]);
});

it('reads Git-quoted paths when a UI stylesheet has a non-ASCII name', () => {
  const patch = [
    'diff --git "a/apps/web/src/caf\\303\\251.css" "b/apps/web/src/caf\\303\\251.css"',
    '--- /dev/null',
    '+++ "b/apps/web/src/caf\\303\\251.css"',
    '@@ -0,0 +1 @@',
    '+.sign { color: red; }',
  ].join('\n');

  expect(uiLibraryUse(patch, (file) => (file.endsWith('café.css') ? '.sign { color: red; }' : '')).outside).toEqual([
    'apps/web/src/café.css',
  ]);
});

it.each(['pure', 'edited'])('flags newly out-of-library styles on a %s rename', (kind) => {
  const escaped = 'caf\\303\\251.css';
  const before = `apps/web/src/components/glass/${escaped}`;
  const after = `apps/web/src/${escaped}`;
  const source = ['.account-card { color: red; }', '.account { display: grid; }'];
  const patch = [
    `diff --git "a/${before}" "b/${after}"`,
    `rename from "${before}"`,
    `rename to "${after}"`,
    ...(kind === 'edited'
      ? [
          `--- "a/${before}"`,
          `+++ "b/${after}"`,
          '@@ -1,2 +1,2 @@',
          ' ' + source[0],
          '-.account { display: flex; }',
          '+' + source[1],
        ]
      : []),
  ].join('\n');
  const file = 'apps/web/src/café.css';

  expect(uiLibraryUse(patch, (path) => (path === file ? source.join('\n') : '')).outside).toEqual([file]);
});

it('flags a new declaration when the unchanged selector falls outside the diff', () => {
  const file = 'apps/web/src/panel.css';
  const patch = [
    'diff --git a/' + file + ' b/' + file,
    '+++ b/' + file,
    '@@ -3,4 +3,5 @@ code {',
    '   display: grid;',
    '   color: var(--ink);',
    '   margin: var(--space);',
    '+  padding: var(--space-4);',
    ' }',
  ].join('\n');
  const head = [
    '.account-card {',
    '  gap: var(--space);',
    '  display: grid;',
    '  color: var(--ink);',
    '  margin: var(--space);',
    '  padding: var(--space-4);',
    '}',
  ].join('\n');

  expect(uiLibraryUse(patch, () => head).outside).toEqual([file]);
  expect(uiLibraryUse(patch, () => head.replace('padding:', 'width:'))).toEqual({
    used: [],
    outside: [],
    available: false,
    incomplete: true,
  });
});

it('flags a changed class that activates a rule on an unchanged inline style', () => {
  const file = 'apps/web/src/Panel.tsx';
  const head = ['<div', '  className="account-card"', '  style={{ padding: "var(--space)" }}', '/>'];
  const patch = [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1,4 +1,4 @@',
    ` ${head[0]}`,
    '-  className="account-panel"',
    `+${head[1]}`,
    ` ${head[2]}`,
    ` ${head[3]}`,
  ].join('\n');

  expect(uiLibraryUse(patch, () => head.join('\n')).outside).toEqual([file]);
});
