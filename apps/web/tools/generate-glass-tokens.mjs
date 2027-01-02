import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import console from 'node:console';
import process from 'node:process';
import { format, resolveConfig } from 'prettier';
import { edgeParts, pixelRows } from './pixel-rows.mjs';

const source = new URL('../../../docs/design/ogm-glass/tokens.json', import.meta.url);
const destination = new URL('../src/glass-tokens.css', import.meta.url);
const pointerDestination = new URL('../public/glass-pointer-tokens.css', import.meta.url);
const boardDestination = new URL('../src/glass-board-tokens.css', import.meta.url);
const edgeDestination = new URL('../src/glass-edge-tokens.css', import.meta.url);
const tokens = JSON.parse(await readFile(source, 'utf8'));
const properties = [];
const accentProperties = [];
const sliderProperties = [];
const pointerProperties = [];
const baseValues = new Map();
function emit(name, value) {
  baseValues.set(name, String(value));
  const target =
    name === 'component-pc-legend-fill'
      ? pointerProperties
      : String(value).includes('var(--ogm-action-color)')
        ? accentProperties
        : String(value).includes('var(--ogm-slider-fill)')
          ? sliderProperties
          : properties;
  target.push(`  --ogm-${name}: ${scaled(name, String(value))};`);
}
/* The player's text size (Settings) scales every glass font; 1 keeps the design's pixels. */
function scaled(name, value) {
  if (!/-font(-sm|-lg)?$|^type-(h1|num|cap)$/.test(name.replace(/^component-/, ''))) return value;
  return value.replace(/(^| )(\d+(?:\.\d+)?px)(?=[ /])/, '$1calc($2 * var(--ogm-text-scale, 1))');
}
for (const [group, entries] of Object.entries(tokens.color)) {
  for (const [name, token] of Object.entries(entries)) {
    if (Array.isArray(token.$value)) token.$value.forEach((value, i) => emit(`${group}-${name}-${i + 1}`, value));
    else emit(`${group}-${name}`, token.$value);
  }
}
for (const name of ['fill', 'fill-strong', 'blur', 'edge', 'card-fill', 'card-fill-hi']) {
  emit(`glass-${name}`, tokens.glass[name].$value);
}
for (const [name, value] of Object.entries(tokens.component)) emit(`component-${name}`, value);
for (const [name, value] of Object.entries(tokens.radius)) emit(`radius-${name}`, value);
for (const [name, value] of Object.entries(tokens.size.orb)) emit(`orb-${name}`, value);
for (const [name, value] of Object.entries(tokens.size.pill)) emit(`pill-${name}`, value);
tokens.space.forEach((value, i) => emit(`space-${i + 1}`, value));
function fontStack(type) {
  return [type.family, ...type.fallback]
    .map((family) => (family === 'system-ui' || family === 'sans-serif' ? family : `'${family}'`))
    .join(', ');
}
emit('font-display', fontStack(tokens.type.display));
emit('font-body', fontStack(tokens.type.body));
const h1 = /^(\d+px)\/(\d+) display$/.exec(tokens.type.scale.h1);
if (!h1) throw new Error('Invalid h1 typography token');
emit('type-h1', `${h1[2]} ${h1[1]}/1.1 var(--ogm-font-display)`);
const num = /^(\d+px)\/(\d+) display tabular$/.exec(tokens.type.scale.num);
const cap = /^(\d+px)\/(\d+) body, uppercase, ([.\d]+em)$/.exec(tokens.type.scale.cap);
if (!num || !cap) throw new Error('Invalid numeric or caption typography token');
emit('type-num', `${num[2]} ${num[1]}/1 var(--ogm-font-display)`);
emit('type-cap', `${cap[2]} ${cap[1]}/1 var(--ogm-font-body)`);
emit('type-cap-spacing', cap[3]);

for (const name of ['ease', 'spring']) {
  emit(`motion-${name}`, tokens.motion[name].$value);
  emit(`motion-${name}-duration`, tokens.motion[name].duration);
}
/*
 * Themes (core #2489): dark is the base; a theme overrides base tokens on [data-ogm-theme=<name>], set on <html> by the
 * Settings toggle or on any subtree (the catalogue shows both modes side by side). A custom property resolves its var()
 * where it is declared, so the theme block also redeclares every base token that reads another token.
 */
const themeBlocks = Object.entries(tokens.themes ?? {}).map(([theme, delta]) => {
  // Prism uses the light glass materials with a different ground and accent glows.
  const overrides = theme === 'prism' ? { ...tokens.themes.light, ...delta } : delta;
  const lines = ['  color-scheme: light;'];
  for (const [name, value] of Object.entries(overrides)) {
    if (name.startsWith('$')) continue;
    if (!baseValues.has(name)) throw new Error(`themes.${theme}.${name} overrides no base token`);
    lines.push(`  --ogm-${name}: ${scaled(name, String(value))};`);
  }
  for (const line of properties) {
    const name = /^ {2}--ogm-([\w-]+):/.exec(line)[1];
    if (!(name in overrides) && line.includes('var(--ogm-')) lines.push(line);
  }
  return `[data-ogm-theme='${theme}'] {\n${lines.join('\n')}\n}\n`;
});
const boardProperties = Object.entries(tokens.board)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --${name}: ${value};`);
const workCardGradients = Object.entries(tokens.workCardGradients)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-work-card-${name}: ${value};`);
const audioArt = Object.entries(tokens.audioArt)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-audio-art-${name}: ${value};`);
const requestLight = Object.entries(tokens.requestLight)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-request-light-${name}: ${value};`);
const canvasSlider = Object.entries(tokens.canvasSlider)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-canvas-slider-${name}: ${value};`);
const costBar = Object.entries(tokens.costBar)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-cost-bar-${name}: ${value};`);
const logoPair = Object.entries(tokens.logoPair)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-logo-pair-${name}: ${value};`);
const handoffCard = Object.entries(tokens.handoffCard)
  .filter(([name]) => !name.startsWith('$'))
  .map(([name, value]) => `  --ogm-handoff-card-${name}: ${value};`);
/* Board ports keep the board's one value per line (prettier would wrap each gradient over many lines). */
const boardOutput = `/* Generated from docs/design/ogm-glass/tokens.json. Do not edit. */\n/* prettier-ignore */\n.ogm-board {\n${boardProperties.join('\n')}\n}\n/* prettier-ignore */\n:is(.ogm-work-card-media, .wk-img)[data-fallback] {\n${workCardGradients.join('\n')}\n}\n/* prettier-ignore */\n.asset-browser-audio-art {\n${audioArt.join('\n')}\n}\n/* prettier-ignore */\n.ogm-request-light {\n${requestLight.join('\n')}\n}\n/* prettier-ignore */\n.ogm-slider-canvas {\n${canvasSlider.join('\n')}\n}\n/* prettier-ignore */\n.ogm-cost-bar {\n${costBar.join('\n')}\n}\n/* prettier-ignore */\n:is(.ogm-handoff-card, .ogm-handoff-card-menu) {\n${handoffCard.join('\n')}\n}\n/* prettier-ignore */\n.ogm-logo-pair {\n${logoPair.join('\n')}\n}\n`;
const output = await format(
  `/* Generated from docs/design/ogm-glass/tokens.json. Do not edit. */\n:root,\n[data-ogm-theme='dark'] {\n  color-scheme: dark;\n${properties.join('\n')}\n}\n` +
    themeBlocks.join('') +
    `:is(.ogm-tone-go, .ogm-tone-create, .ogm-tone-warn, .ogm-tone-info, .ogm-tone-danger, .ogm-tone-live, .ogm-tone-glassy, .ogm-accent-go, .ogm-accent-create, .ogm-accent-warn, .ogm-accent-info, .ogm-accent-danger, .ogm-accent-live) {\n${accentProperties.join('\n')}\n}\n` +
    `:is(.ogm-glass-slider, .ogm-slider-field) {\n${sliderProperties.join('\n')}\n}\n`,
  { ...(await resolveConfig(fileURLToPath(destination))), parser: 'css' },
);
/* The edge drawn cheaper in Safari's engine (pixel-rows.mjs), the only one that knows this value. Everything else keeps
   the edge's blur. The doubled selectors win over glass-tokens.css in whatever order a page loads the two. */
const pixelEdges = [
  [":root:root,\n[data-ogm-theme='dark'][data-ogm-theme]", tokens.component.rim],
  ...['light', 'prism'].map((theme) => [
    `[data-ogm-theme='${theme}'][data-ogm-theme]`,
    { ...tokens.themes.light, ...tokens.themes[theme] }['component-rim'],
  ]),
];
const pixelEdge = (density) =>
  `@media (resolution: ${density}dppx) {\n${pixelEdges
    .map(([selector, rim]) => {
      const { top, bottom, sides, between } = edgeParts(rim, density);
      return `${selector} {\n  --ogm-component-rim: ${pixelRows(rim, density)};\n  --ogm-component-rim-top: ${top};\n  --ogm-component-rim-bottom: ${bottom};\n  --ogm-component-rim-sides: ${sides};\n  --ogm-component-rim-sides-between: ${between};\n}`;
    })
    .join('\n')}\n}`;
const edgeOutput = await format(
  `/* Generated from docs/design/ogm-glass/tokens.json. Do not edit. */\n@supports (background: -webkit-named-image(i)) {\n${pixelEdge(2)}\n${pixelEdge(3)}\n}\n`,
  { ...(await resolveConfig(fileURLToPath(edgeDestination))), parser: 'css' },
);
const pointerOutput = await format(
  `/* Generated from docs/design/ogm-glass/tokens.json. Do not edit. */\n:root {\n${pointerProperties.join('\n')}\n}\n`,
  { ...(await resolveConfig(fileURLToPath(pointerDestination))), parser: 'css' },
);
for (const [path, content] of [
  [destination, output],
  [pointerDestination, pointerOutput],
  [boardDestination, boardOutput],
  [edgeDestination, edgeOutput],
]) {
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8').catch(() => '')) !== content) {
      console.error(`${fileURLToPath(path)} is stale; run node apps/web/tools/generate-glass-tokens.mjs`);
      process.exitCode = 1;
    }
  } else await writeFile(path, content);
}
