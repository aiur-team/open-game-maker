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

/* Safari's engine blurs every shadow of every glass part anew each time it draws; without a graphics card the thin lines
   made one picture of a chat take twice as long at density 3, that of most iPhones. Hard lines give the same picture. At
   density 3 the engine drops some lines without any blur, so there each has 0.01px. Chrome's engine keeps the blur. */
it("draws the thin lines of the edge without blur in Safari's engine at density 2 and 3, in every theme", () => {
  const read = (file: string) => readFileSync(resolve(root, `apps/web/src/${file}.css`), 'utf8');
  const blurs = (css: string) =>
    [...css.matchAll(/--ogm-component-rim:\s*([^;]+);/g)].map(([, edge]) =>
      [...edge!.matchAll(/inset \S+ \S+ (\S+) \S+ rgba/g)].map(([, blur]) => Number.parseFloat(blur!)),
    );
  const everywhere = blurs(read('glass-tokens'));
  expect(everywhere).toHaveLength(3);
  const soft = everywhere.map((edge) => edge.filter((blur) => blur > 1));
  const [engine, ...densities] = read('glass-edge-tokens').split('@media ');
  expect(engine).toContain('@supports (background: -webkit-named-image(i))');
  expect(densities.map((css) => css.split(' {')[0])).toEqual(['(resolution: 2dppx)', '(resolution: 3dppx)']);
  for (const [index, hard] of [0, 0.01].entries()) {
    const edges = blurs(densities[index]!);
    expect(edges.map((edge) => edge.filter((blur) => blur !== hard))).toEqual(soft);
    for (const edge of edges) expect(edge).toContain(hard);
  }
});

/* The games' cards draw the edge in parts, since the engine's work grows with the surface under each line. The parts must
   stay the same edge: every line of it is in a part, and the painted sides are as dark as the lines they stand for. */
it("gives a big card the same edge in parts in Safari's engine", () => {
  const css = readFileSync(resolve(root, 'apps/web/src/glass-edge-tokens.css'), 'utf8').replace(/\s+/g, ' ');
  const read = (name: string) =>
    [...css.matchAll(new RegExp(`--ogm-component-${name}: ([^;]+);`, 'g'))].map(([, v]) => v!);
  const lines = (edge: string) => edge.split(/, ?(?=inset)/);
  const names = ['rim', 'rim-top', 'rim-bottom', 'rim-sides', 'rim-sides-between'];
  const [whole, top, bottom, sides, between] = names.map(read);
  expect(whole).toHaveLength(6);
  for (const [index, edge] of whole!.entries()) {
    const [above, below] = [lines(top![index]!), lines(bottom![index]!)];
    expect(new Set([...above, ...below])).toEqual(new Set(lines(edge)));
    const both = above.filter((line) => below.includes(line));
    const clear = both
      .filter((line) => line.startsWith('inset 3px 0'))
      .reduce((rest, line) => rest * (1 - Number(/([\d.]+)\)$/.exec(line)![1])), 1);
    /* The outermost column has every line of its side over it; each side starts with it. */
    const darkest = [...sides![index]!.matchAll(/to (?:left|right), rgba\([^)]*, ([\d.]+)\) 0 /g)].map(([, v]) =>
      Number(v),
    );
    expect(darkest).toHaveLength(2);
    for (const dark of darkest) expect(dark).toBeCloseTo(1 - clear, 2);
    /* In the editor's chat the same columns lie in its background and leave out the two strips, or those would show twice. */
    const columns = (value: string) => value.match(/linear-gradient\((?:[^()]|\([^)]*\))*\)/g);
    expect(columns(between![index]!)).toEqual(columns(sides![index]!));
    expect(between![index]!.match(/0 top 28px \/ \S+ calc\(100% - 56px\)/g)).toHaveLength(2);
  }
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
