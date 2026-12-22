#!/usr/bin/env node
/*
 * UI library audit (core #2422): lists every button, card, panel, modal, form control, progress bar, chip, tab, list
 * row and toast in the OGM UI surfaces, and whether it is built from the shared library
 * (apps/web/src/components/glass) or from its own markup and CSS. Writes docs/design/ui-library-audit.md.
 *
 *   node apps/web/tools/ui-audit.mjs            rewrite the inventory
 *   node apps/web/tools/ui-audit.mjs --json     print the raw findings
 */
import console from 'node:console';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const out = join(repo, 'docs/design/ui-library-audit.md');
export const LIBRARY_DIRECTORIES = ['apps/web/src/components/glass/', 'packages/host/src/components/glass/'];

export const SURFACES = [
  { name: 'Web app', root: 'apps/web/src', ext: /\.tsx$/ },
  { name: 'Marketing site and docs', root: 'apps/site/src', ext: /\.ts$/ },
  { name: 'Game host overlay', root: 'packages/host/src', ext: /\.ts$/ },
];

/* Library components, by the kind of element they replace. */
export const LIBRARY = {
  button: [
    'GlassButton',
    'GlassOrb',
    'GlassBoardButton',
    'GlassPlayButton',
    'GlassMenuItem',
    'GlassChoice',
    'GlassOption',
    'GlassWantButtons',
    'GlassDevAction',
    'GlassEditorPick',
    'SoundReviewButton',
    'GlassBoardButton',
  ],
  'card / panel': [
    'GlassPane',
    'GlassCover',
    'GlassActivityBanner',
    'GlassEmptyState',
    'GlassAdjustTile',
    'GlassFontPreview',
    'GlassFontTile',
    'GlassDevPanel',
    'GlassDevControlGroup',
    'GlassDevPanelActions',
    'AudioBrowserLayout',
    'SoundAlbum',
    'GlassEditorAlbum',
  ],
  'modal / sheet': ['GlassDialog', 'GlassSheet', 'GlassSaveSheet'],
  input: [
    'GlassInput',
    'GlassBoardInput',
    'GlassTextarea',
    'GlassField',
    'GlassComposerChrome',
    'GlassDevControl',
    'GlassDevSwatches',
  ],
  select: ['GlassSelect'],
  checkbox: ['GlassCheckbox'],
  toggle: ['GlassSwitch'],
  slider: ['GlassSlider'],
  'progress bar': ['GlassProgress', 'GlassResourceMeter', 'GlassStepDots', 'GlassSelectionDots'],
  'chip / tag': ['GlassTag', 'GlassStatus', 'GlassResourceChip', 'GlassDrillTally'],
  tabs: ['GlassSegmented'],
  'list row': [
    'GlassRow',
    'GlassActivityRow',
    'GlassSummaryRow',
    'GlassSaveSlot',
    'GlassSaveHistory',
    'SoundTrack',
    'GlassEditorTrack',
  ],
  toast: ['GlassToast'],
  menu: ['GlassMenu', 'GlassEditorPicks'],
  message: ['GlassChatMessage', 'GlassChatStep'],
};

/* Own markup: element patterns that bypass the library. Order matters: the first match on a line wins. */
export const OWN = [
  ['checkbox', /<input\b[^>]*type=["']checkbox["']|type:\s*["']checkbox["']/],
  ['slider', /<input\b[^>]*type=["']range["']/],
  ['toggle', /role=["']switch["']/],
  ['input', /<input\b|<textarea\b|createElement\(["'](?:input|textarea)["']\)/],
  ['select', /<select\b|createElement\(["']select["']\)/],
  ['button', /<button\b|createElement\(["']button["']\)/],
  ['modal / sheet', /<Dialog\b|role=["'](?:alert)?dialog["']|<dialog\b/],
  ['progress bar', /role=["']progressbar["']|<progress\b|<MenuRing\b/],
  ['tabs', /role=["']tab(?:list)?["']/],
  ['chip / tag', /<Pill\b/],
  ['toast', /role=["']status["'][^>]*toast|className=["'][^"']*toast/],
];

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

export function scan() {
  const libraryKind = new Map(Object.entries(LIBRARY).flatMap(([kind, names]) => names.map((n) => [n, kind])));
  const libraryPattern = new RegExp(`<(${[...libraryKind.keys()].join('|')})\\b`, 'g');
  const findings = [];
  for (const surface of SURFACES) {
    for (const path of walk(join(repo, surface.root)).sort()) {
      const file = relative(repo, path);
      if (!surface.ext.test(file) || /\.(test|spec)\.|\/test\/|\.d\.ts$/.test(file)) continue;
      if (LIBRARY_DIRECTORIES.some((directory) => file.startsWith(directory))) continue;
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((text, index) => {
          const line = index + 1;
          for (const match of text.matchAll(libraryPattern)) {
            findings.push({ surface: surface.name, file, line, kind: libraryKind.get(match[1]), source: match[1] });
          }
          const own = OWN.find(([, pattern]) => pattern.test(text));
          if (own) findings.push({ surface: surface.name, file, line, kind: own[0], source: 'own' });
        });
    }
  }
  return findings;
}

export function render(findings) {
  const kinds = Object.keys(LIBRARY);
  const count = (list, kind, lib) => list.filter((f) => f.kind === kind && (f.source !== 'own') === lib).length;
  const lines = [
    '# UI library audit',
    '',
    'Generated by `node apps/web/tools/ui-audit.mjs` (core #2422); do not edit by hand. "Library" is a component from',
    '`apps/web/src/components/glass` (see [ui-library.md](ui-library.md)); "own" is raw markup styled by its screen.',
    'Migration of the "own" rows is core #2423; the CI gate that stops new ones is core #2424.',
    '',
    '## Summary',
    '',
    '| Kind | Library | Own | Library share |',
    '| --- | ---: | ---: | ---: |',
  ];
  let libTotal = 0;
  let ownTotal = 0;
  for (const kind of kinds) {
    const lib = count(findings, kind, true);
    const own = count(findings, kind, false);
    if (!lib && !own) continue;
    libTotal += lib;
    ownTotal += own;
    lines.push(`| ${kind} | ${lib} | ${own} | ${Math.round((100 * lib) / (lib + own))} % |`);
  }
  lines.push(
    `| **all** | **${libTotal}** | **${ownTotal}** | **${Math.round((100 * libTotal) / (libTotal + ownTotal))} %** |`,
  );
  lines.push('');
  lines.push(
    'Cards and panels built as plain `div`s with their own CSS are not detectable by markup, so this count misses',
  );
  lines.push('them; the file list below is where to look for them.');
  lines.push('');

  for (const surface of SURFACES) {
    const inSurface = findings.filter((f) => f.surface === surface.name);
    if (!inSurface.length) continue;
    lines.push(`## ${surface.name} (\`${surface.root}\`)`, '');
    lines.push('| File | Library | Own (kind: lines) |', '| --- | --- | --- |');
    const files = [...new Set(inSurface.map((f) => f.file))];
    for (const file of files) {
      const rows = inSurface.filter((f) => f.file === file);
      const lib = [...new Set(rows.filter((f) => f.source !== 'own').map((f) => f.source))].join(', ');
      const own = kinds
        .map((kind) => {
          const at = rows.filter((f) => f.kind === kind && f.source === 'own').map((f) => f.line);
          return at.length ? `${kind}: ${at.join(', ')}` : '';
        })
        .filter(Boolean)
        .join('; ');
      lines.push(`| \`${file.slice(surface.root.length + 1)}\` | ${lib || '–'} | ${own || '–'} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = scan();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(findings, null, 1));
  } else {
    writeFileSync(out, render(findings));
    console.log(`wrote ${relative(repo, out)}`);
  }
}
