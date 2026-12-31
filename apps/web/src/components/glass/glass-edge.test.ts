// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

import surfaces from './glass-edge.surfaces.json';

/* Creator, 2026-12-30 (ticket 5022): one glass edge "everywhere that has glass", and "don't convert flat areas in glass".
   So no stylesheet draws a glass edge or shine of its own, and nothing gains the edge without being listed as glass.
   When a part is glass: skills/gm-glass/references/glass-or-flat.md. */
const root = resolve(process.cwd(), '../..');
const sheets = ['apps/web/src', 'packages/host/src'].flatMap((dir) =>
  readdirSync(resolve(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => (file.endsWith('.css') && !file.endsWith('tokens.css')) || /-style\.ts$/.test(file))
    .map((file) => `${dir}/${file}`),
);

type Rule = { file: string; selector: string; body: string };
const rulesOf = (file: string, css: string): Rule[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    file,
    selector: selector!.trim().replace(/\s+/g, ' '),
    body: body!.replace(/\s+/g, ' '),
  }));
const rules = sheets.flatMap((file) => rulesOf(file, readFileSync(resolve(root, file), 'utf8')));

const white = String.raw`(?:white|#fff(?:fff)?\b|rgba?\(\s*255[ ,]+255[ ,]+255|var\(--ogm-component-white\))`;
/* A token that is a light falling from the top is a shine under another name. The voice orb's highlight is its own art. */
const shines = [
  ...readFileSync(resolve(root, 'apps/web/src/tokens.css'), 'utf8')
    .concat(readFileSync(resolve(root, 'apps/web/src/glass-tokens.css'), 'utf8'))
    .concat(readFileSync(resolve(root, 'apps/web/src/glass-board-tokens.css'), 'utf8'))
    .matchAll(new RegExp(String.raw`(--[\w-]+):\s*linear-gradient\(\s*(?:180deg|to bottom),\s*${white}`, 'g')),
]
  .map(([, name]) => name!)
  .filter((name) => name !== '--ogm-component-voice-core-highlight');
const copies: [string, RegExp][] = [
  ['a shine', new RegExp(['gloss', 'glow-sheen', ...shines].join('|'))],
  [
    'a white light from the top',
    new RegExp(String.raw`background[^;]*linear-gradient\(\s*(?:180deg|to bottom),\s*${white}`),
  ],
  ['a white line inside the top', new RegExp(String.raw`inset 0 -?(?:0?\.5|1)px[^,;]*?(?:color-mix\([^;]*?)?${white}`)],
  [
    'a white gradient ring',
    new RegExp(String.raw`background[^;]*linear-gradient\([^;]*${white}[^;]*;.*mask[^;]*(?:content-box|edge-ring)`),
  ],
  ['an own ring mask', /mask(?:-image)?:[^;]*content-box/],
  ['an own list of edge shadows', /box-shadow:[^;]*inset 0 -?[\d.]+px [\d.]+px -[\d.]+px/],
  [
    'an even white border on blurred glass',
    new RegExp(String.raw`^(?=.*backdrop-filter: ?(?!none)).*border(?:-color)?:[^;]*${white}`),
  ],
];
/* The moving page background behind the glass has a light of its own; it is no surface. */
const backdrop = '.glow-backdrop::after';
const own = (rule: Rule) =>
  copies.filter(([, pattern]) => pattern.test(rule.body)).map(([what]) => `${rule.file}: ${rule.selector}: ${what}`);

/* `inherit` and the host's own name for the token are the token too. */
const edge = /box-shadow:[^;]*var\(--(?:ogm-component-rim|ogm-glass-edge|te-rim)\b/;
const edged = (list: Rule[]) =>
  list
    .filter(({ body }) => edge.test(body))
    .flatMap(({ file, selector }) =>
      selector.split(/,(?![^(]*\))/).map((part) => `${file.replace(/^.*\/src\//, '')}: ${part.trim()}`),
    )
    .sort();

it('draws no glass edge or shine beside the shared one', () => {
  expect(rules.filter(({ selector }) => selector !== backdrop).flatMap(own)).toEqual([]);
});

it('puts the edge on the listed glass parts and on nothing else', () => {
  expect([...new Set(edged(rules))]).toEqual(surfaces);
});

/* Both engines blur every shadow of every glass part anew each time they draw; without a graphics card that made one
   picture of the editor take about twice as long. Where hard lines give the same picture they take the blur's place:
   everywhere in Chrome's engine on sharp screens, and for the thin lines in Safari's at density 2. At density 3 Safari's
   engine drops some hard lines, and a plain monitor is too coarse for them, so there the blur stays. */
it('draws the edge with less blur only where an engine gives the same picture, in every theme', () => {
  const read = (file: string) => readFileSync(resolve(root, `apps/web/src/${file}.css`), 'utf8');
  const blurs = (part: string) =>
    [...part.matchAll(/--ogm-component-rim:\s*([^;]+);/g)].map(([, edge]) =>
      [...edge!.matchAll(/inset \S+ \S+ (\S+) \S+ rgba/g)].map(([, blur]) => Number.parseFloat(blur!)),
    );
  const [, chrome, safari, ...more] = read('glass-edge-tokens').split('@supports ');
  expect(more).toEqual([]);
  expect(chrome).toMatch(/^\(-webkit-app-region: none\) \{\s*@media \(min-resolution: 1\.5dppx\) \{/);
  expect(safari).toMatch(/^\(background: -webkit-named-image\(i\)\) \{\s*@media \(resolution: 2dppx\) \{/);
  const everywhere = blurs(read('glass-tokens'));
  expect(everywhere).toHaveLength(3);
  for (const edge of everywhere) expect(Math.min(...edge)).toBeGreaterThan(0);
  expect(blurs(chrome!).map((edge) => Math.max(...edge))).toEqual([0, 0, 0]);
  // The soft shadows stay as they are; only the thin lines, blurred by less than a pixel, turn hard.
  expect(blurs(safari!).map((edge) => edge.filter(Boolean))).toEqual(
    everywhere.map((edge) => edge.filter((b) => b > 1)),
  );
});

it('notices an own copy and a flat part that turned to glass', () => {
  const found = (css: string) => rulesOf('x.css', css).flatMap(own).length;
  expect(found('.a { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3); }')).toBe(1);
  expect(
    found('.a { background: linear-gradient(180deg, white, transparent); mask: var(--ogm-component-edge-ring); }'),
  ).toBeGreaterThan(0);
  expect(found('.a { backdrop-filter: blur(9px); border: 1px solid rgba(255, 255, 255, 0.3); }')).toBe(1);
  expect(found('.a { background: var(--card-gloss), #111; }')).toBe(1);
  expect(found('.a { background: linear-gradient(180deg, rgba(255, 255, 255, 0.24), transparent), #111; }')).toBe(1);
  expect(found('.a { border-top: 1px solid rgba(255, 255, 255, 0.1); }')).toBe(0);
  expect(edged(rulesOf('src/x.css', '.ulist > .row::after { box-shadow: var(--ogm-component-rim); }'))).toHaveLength(1);
});
