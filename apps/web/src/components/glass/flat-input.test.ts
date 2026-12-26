// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/* Kevin, 2026-12-22, on the approved task window: "i also like the design input boxes more, the way theyre flat, update
   across all in the app." One surface for every input box: the field fill and an even thin line. */
const root = resolve(process.cwd(), 'src');
const rules = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.css') && !file.endsWith('tokens.css'))
  .flatMap((file) =>
    [
      ...readFileSync(resolve(root, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g),
    ].flatMap(([, selectors, body]) =>
      selectors!.split(/,(?![^(]*\))/).map((selector) => ({ file, selector: selector.trim(), body: body! })),
    ),
  );

/* The box itself or its drawn edge, not a button, a label or a chip inside it. */
const box =
  /(\.ogm-glass-input|\.g \.input|\.ogm-glass-note-field|\.ogm-note-review|\.catalogue-search|\.gf\.search|\.ogm-asset-flag-composer|\.executor-chat-bar\.ogm-glass-pane|\.ogm-glass-composer|\.ogm-glass-composer aiur-composer::part\(card\)|\.ogm-glass-select)(::before|::after|:[\w-]+(\([^)]*\))?)*$/;
const boxes = rules.filter(({ selector }) => box.test(selector));

it('finds each kind of input box', () => {
  for (const part of [
    '.ogm-glass-input',
    '.g .input',
    '.catalogue-search',
    '.ogm-glass-note-field',
    '.ogm-glass-composer',
    '.ogm-glass-select',
  ])
    expect(boxes.map(({ selector }) => selector)).toContain(part);
});

it('gives no input box a glass rim, a shine or a drop shadow of its own', () => {
  /* The composer's variables for its buttons are not the box. */
  const own = boxes.filter(({ body }) =>
    /component-(rim\b|border-light-tb|border-dark-lr|shadow-soft|pane-shadow)|glass-edge|board-rim|glass-gloss\), var\(--ogm-(glass|component)-(fill|field)/.test(
      body.replace(/--(aiur-composer-(button-bg|glow-rim)|ogm-component-rim):[^;]*;/g, ''),
    ),
  );
  expect(own.map(({ file, selector }) => `${file}: ${selector}`)).toEqual([]);
});

/* The glass rim is painted by a shared list of `::after` selectors, not by the box's own rule. */
it('paints no glass rim over a picker', () => {
  const rimmed = rules.filter(
    ({ selector, body }) => selector === '.ogm-glass-select::after' && body.includes('component-rim'),
  );
  expect(rimmed.map(({ file }) => file)).toEqual([]);
});

it.each([
  ['.ogm-glass-input', 'border: 1px solid var(--ogm-ink-rule)', 'background: var(--ogm-component-field-fill)'],
  ['.g .input', 'border: 1px solid var(--rule)', 'background: var(--field-fill)'],
  ['.catalogue-search', 'border: 1px solid var(--ogm-ink-rule)', 'background: var(--ogm-component-field-fill)'],
  [
    '.ogm-glass-note-field',
    'box-shadow: inset 0 0 0 1px var(--ogm-ink-rule)',
    'background: var(--ogm-component-field-fill)',
  ],
  ['.ogm-glass-select', 'border: 1px solid var(--ogm-ink-rule)', 'background: var(--ogm-component-field-fill)'],
  [
    '.ogm-glass-composer',
    '--aiur-composer-shadow: inset 0 0 0 1px var(--ogm-ink-rule)',
    '--aiur-composer-bg: var(--ogm-component-field-fill)',
  ],
])('draws %s with the one line and the one fill', (selector, line, fill) => {
  const body = boxes.filter((rule) => rule.selector === selector).map((rule) => rule.body);
  expect(body.join('')).toContain(line);
  expect(body.join('')).toContain(fill);
});

/* The flat field takes the theme's ink, so a theme that lightens the field fill has to lighten this one too. */
it('gives the flat field a fill of its own in every theme that changes the field fill', () => {
  const tokens = readFileSync(resolve(root, 'glass-tokens.css'), 'utf8');
  const fills = (name: string) => tokens.match(new RegExp(`--ogm-component-${name}:[^;]+;`, 'g'))?.length;
  expect(fills('field-flat-fill')).toBe(fills('field-fill'));
});
