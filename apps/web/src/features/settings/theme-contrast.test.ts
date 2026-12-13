import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

type Colour = [number, number, number, number];
const tokens = JSON.parse(readFileSync(join(process.cwd(), '../../docs/design/ogm-glass/tokens.json'), 'utf8'));
const glowPalettes = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
];

function colour(value: string): Colour {
  if (value.startsWith('#') && value.length === 4) value = value.replace(/\w/g, '$&$&');
  if (value.startsWith('#'))
    return [0, 2, 4].map((i) => parseInt(value.slice(i + 1, i + 3), 16) / 255).concat(1) as Colour;
  const v = value.match(/[\d.]+/g)?.map(Number);
  if (!v || v.length < 3) throw new Error(`Unsupported colour: ${value}`);
  return [v[0]! / 255, v[1]! / 255, v[2]! / 255, v[3] ?? 1];
}
function over(fg: Colour, bg: Colour): Colour {
  return [0, 1, 2].map((i) => fg[i]! * fg[3] + bg[i]! * (1 - fg[3])).concat(1) as Colour;
}
function mixSrgb(first: Colour, second: Colour, weight: number): Colour {
  const firstAlpha = weight * first[3];
  const secondAlpha = (1 - weight) * second[3];
  const alpha = firstAlpha + secondAlpha;
  return [0, 1, 2].map((i) => (firstAlpha * first[i]! + secondAlpha * second[i]!) / alpha).concat(alpha) as Colour;
}
function contrast(a: Colour, b: Colour): number {
  const luminance = (c: Colour) =>
    c
      .slice(0, 3)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}
function ambientGrounds(overrides: Record<string, string>): Colour[] {
  const ground = colour(overrides['ground-night'] ?? tokens.color.ground.night.$value);
  const grounds = [ground];
  for (const palette of glowPalettes) {
    const glows = palette.map((i) => {
      const value = overrides[`glow-${i}`] ?? tokens.color.glow[i]?.$value;
      if (!value) throw new Error(`Missing glow-${i} token`);
      return colour(value);
    });
    grounds.push(...glows.map((glow) => over(glow, ground)));
    // Each palette has an opaque ground. Its glows can overlap within that plane.
    for (const glow of glows) {
      const [r, g, b, alpha] = glow;
      const shoulder: Colour = [r, g, b, alpha / 2];
      for (const neighbour of glows) {
        if (glow !== neighbour) grounds.push(over(shoulder, over(neighbour, ground)));
      }
    }
  }
  return grounds;
}
function mixOklab(a: Colour, b: Colour, weight: number): Colour {
  const lab = (c: Colour) => {
    const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
    const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
    const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const x = lab(a),
    y = lab(b);
  const [L, A, B] = x.map((v, i) => v * weight + y[i]! * (1 - weight));
  const l = (L! + 0.3963377774 * A! + 0.2158037573 * B!) ** 3;
  const m = (L! - 0.1055613458 * A! - 0.0638541728 * B!) ** 3;
  const s = (L! - 0.0894841775 * A! - 1.291485548 * B!) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
    .map((v) => Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)))
    .concat(1) as Colour;
}
it.each(['dark', 'light', 'prism'])('%s text and focus contrast over the theme surfaces', (mode) => {
  const isLight = mode !== 'dark';
  const overrides: Record<string, string> = isLight ? { ...tokens.themes.light, ...tokens.themes[mode] } : {};
  const get = (name: string, value: string) => colour(overrides[name] ?? value);
  const grounds = ambientGrounds(overrides);
  const texts = [
    get('ink-ink', tokens.color.ink.ink.$value),
    get('ink-ink-2', tokens.color.ink['ink-2'].$value),
    get('ink-muted', tokens.color.ink.muted.$value),
  ];
  const focus = get('role-focus', tokens.color.role.focus.$value);
  expect(contrast(texts[0]!, get('component-status-wait', tokens.component['status-wait']))).toBeGreaterThanOrEqual(
    4.5,
  );
  const fills = [
    get('glass-fill', tokens.glass.fill.$value),
    ...['field', 'button', 'message-agent', 'tag'].map((n) =>
      get(`component-${n}-fill`, tokens.component[`${n}-fill`]),
    ),
  ];
  if (isLight) fills.push(get('glass-fill-strong', tokens.glass['fill-strong'].$value));
  const roles = ['go', 'create', 'needs-you', 'working', 'agents', 'danger'];
  const mix = parseFloat(overrides['component-accent-ink-mix'] ?? tokens.component['accent-ink-mix']) / 100;
  const fieldFill = get('component-field-fill', tokens.component['field-fill']);
  const inkDark = colour(tokens.color.ink.dark.$value);
  for (const role of roles)
    expect(contrast(inkDark, colour(tokens.color.role[role].$value))).toBeGreaterThanOrEqual(4.5);
  if (isLight) {
    const checkboxEdge = get('component-checkbox-edge', tokens.component['checkbox-edge']);
    for (const bg of grounds.flatMap((ground) => [ground, over(fieldFill, ground)])) {
      // The field wash stops inside the border. The border blends with the surrounding surface.
      const edge = over(checkboxEdge, bg);
      expect(contrast(edge, bg), 'unchecked checkbox edge against its surroundings').toBeGreaterThanOrEqual(3);
      expect(contrast(edge, over(fieldFill, bg)), 'unchecked checkbox edge against its fill').toBeGreaterThanOrEqual(3);
    }
    const waveformGround = get('ground-night-2', tokens.color.ground['night-2'].$value);
    const [r, g, b] = mixOklab(colour(tokens.color.role.working.$value), texts[0]!, mix);
    const idleWaveform = [r, g, b, Number(overrides['component-waveform-idle-opacity'])] as Colour;
    expect(contrast(over(idleWaveform, waveformGround), waveformGround), 'audio waveform').toBeGreaterThanOrEqual(3);
    expect(overrides['component-catalogue-chip-selected-ink']).toBe('var(--ogm-ink-ink)');
    const stateEdge = get('component-state-edge', tokens.component['state-edge']);
    expect(overrides['component-slider-shadow']).toContain('inset 0 0 0 1px var(--ogm-component-state-edge)');
    expect(contrast(stateEdge, colour(tokens.component.white)), 'slider thumb edge').toBeGreaterThanOrEqual(3);
    const progressTrack = get('component-progress-track', tokens.component['progress-track']);
    for (const role of ['needs-you', 'go', 'working']) {
      expect(
        contrast(stateEdge, colour(tokens.color.role[role].$value)),
        `${role} progress edge`,
      ).toBeGreaterThanOrEqual(3);
    }
    for (const bg of grounds)
      expect(contrast(stateEdge, over(progressTrack, bg)), 'progress edge on track').toBeGreaterThanOrEqual(3);
    const segmentFill = get('component-active-fill', tokens.component['active-fill']);
    const segmentTrack = get('component-segment-fill', tokens.component['segment-fill']);
    expect(contrast(stateEdge, segmentFill), 'selected segment edge on fill').toBeGreaterThanOrEqual(3);
    for (const bg of grounds)
      expect(contrast(stateEdge, over(segmentTrack, bg)), 'selected segment edge on track').toBeGreaterThanOrEqual(3);
    const chipFill = get('component-button-fill', tokens.component['button-fill']);
    const chipAccent = colour(tokens.color.role.working.$value);
    const chip = mixSrgb(chipAccent, chipFill, 0.26);
    for (const bg of grounds) expect(contrast(texts[0]!, over(chip, bg))).toBeGreaterThanOrEqual(4.5);
  }
  for (const bg of grounds) {
    expect(contrast(focus, bg)).toBeGreaterThanOrEqual(3);
    const composer = over(get('glass-fill-strong', tokens.glass['fill-strong'].$value), bg);
    const composerPlaceholder = get('component-composer-placeholder', tokens.component['composer-placeholder']);
    expect(contrast(over(composerPlaceholder, composer), composer)).toBeGreaterThanOrEqual(4.5);
    const composerFocus = mixOklab(colour(tokens.color.role.working.$value), texts[0]!, mix);
    expect(contrast(composerFocus, composer)).toBeGreaterThanOrEqual(3);
    for (const surface of [bg, ...fills.map((fill) => over(fill, bg))]) {
      for (const text of texts) expect(contrast(over(text, surface), surface)).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of fills.map((fill) => over(fill, bg))) {
      for (const role of roles) {
        const ink =
          role === 'danger'
            ? get('role-danger-ink', tokens.color.role['danger-ink'].$value)
            : mixOklab(colour(tokens.color.role[role].$value), texts[0]!, mix);
        expect(contrast(ink, surface), `${role} on ${mode} surface`).toBeGreaterThanOrEqual(
          ['needs-you', 'working', 'danger'].includes(role) ? 4.5 : 3,
        );
      }
    }
    const field = over(fieldFill, bg);
    expect(
      contrast(over(get('component-placeholder', tokens.component.placeholder), field), field),
    ).toBeGreaterThanOrEqual(4.5);
  }
});

it.each(['dark', 'light', 'prism'])('%s card labels stay readable on the shared card fills', (mode) => {
  const dark = mode === 'dark';
  const overrides: Record<string, string> = dark ? {} : { ...tokens.themes.light, ...tokens.themes[mode] };
  const card = colour(tokens.component['card-fill']);
  const cardHi = colour(tokens.component['card-fill-hi']);
  const veil = colour(overrides['component-card-veil-color'] ?? tokens.component['card-veil-color']);
  const ink = colour(dark ? tokens.color.ink.ink.$value : overrides['component-card-ink']!);
  const muted = colour(dark ? tokens.color.ink.muted.$value : overrides['component-card-muted']!);
  const accents = ['go', 'create', 'needs-you', 'working', 'agents', 'danger'];
  const selected = accents.map((role) => mixSrgb(colour(tokens.color.role[role].$value), cardHi, 0.26));
  for (const ground of ambientGrounds(overrides)) {
    for (const fill of [card, cardHi, ...selected]) {
      const surface = over(veil, over(fill, ground));
      expect(contrast(ink, surface), 'card label').toBeGreaterThanOrEqual(4.5);
      expect(contrast(muted, surface), 'card detail').toBeGreaterThanOrEqual(4.5);
    }
  }
});

it.each(['dark', 'light', 'prism'])('%s keeps the cover title readable on the photo shade', (mode) => {
  const overrides: Record<string, string> = mode === 'dark' ? {} : { ...tokens.themes.light, ...tokens.themes[mode] };
  const shade = overrides['component-cover-shade'] ?? tokens.component['cover-shade'];
  const stops = shade.match(/rgba\([^)]+\)/g);
  if (!stops?.[0] || !stops[1]) throw new Error('Expected two colored stops for the cover caption shade');
  const [r, g, b, bottomAlpha] = colour(stops[0]);
  const shoulderAlpha = colour(stops[1])[3];
  // Sample halfway up the dark caption shade over a bright image.
  const titleShade = over([r, g, b, (bottomAlpha + shoulderAlpha) / 2], colour('#ffffff'));
  const ink = overrides['component-cover-ink'] ?? tokens.component['cover-ink'];
  expect(ink, 'cover title ink').toBeDefined();
  expect(contrast(colour(ink), titleShade)).toBeGreaterThanOrEqual(4.5);
});

it('binds the cover title and unchecked checkbox to their contrast tokens', () => {
  const css = readFileSync(join(process.cwd(), 'src/components/glass/glass.css'), 'utf8');
  const gamesCss = readFileSync(join(process.cwd(), 'src/routes/games/games-list.css'), 'utf8');
  expect(css.match(/\.ogm-cover-name\s*\{([^}]+)\}/)?.[1]).toMatch(/color:\s*var\(--ogm-component-cover-ink\)/);
  expect(gamesCss).toMatch(/\.game-tile-meta strong\s*\{[^}]*color:\s*var\(--ogm-component-cover-ink\)/);
  expect(css.match(/\.ogm-glass-checkbox\s*>\s*input\s*\{([^}]+)\}/)?.[1]).toMatch(
    /border:[^;]*var\(--ogm-component-checkbox-edge\)/,
  );
});

it('outlines the light theme switch and distinguishes its thumb in both states', () => {
  const css = readFileSync(join(process.cwd(), 'src/components/glass/glass.css'), 'utf8');
  expect(css).toMatch(/\.ogm-glass-switch\s*\{[^}]*border:[^;]*var\(--ogm-component-switch-edge\)/);
  expect(css).toMatch(/\.ogm-glass-switch::after\s*\{[^}]*border:[^;]*var\(--ogm-component-switch-edge\)/);
  expect(css).toMatch(
    /\.ogm-glass-switch\[aria-checked='true'\]::after\s*\{[^}]*border-color:\s*var\(--ogm-ink-dark\)/,
  );

  const white = colour('#ffffff');
  const go = colour(tokens.color.role.go.$value);
  const checkedEdge = colour(tokens.color.ink.dark.$value);
  expect(contrast(checkedEdge, go), 'checked thumb edge against track').toBeGreaterThanOrEqual(3);
  expect(contrast(checkedEdge, white), 'checked thumb edge against thumb').toBeGreaterThanOrEqual(3);

  for (const palette of [tokens.themes.light, { ...tokens.themes.light, ...tokens.themes.prism }]) {
    expect(palette['component-switch-edge']).toBe('var(--ogm-component-card-ink)');
    const edge = colour(palette['component-card-ink']);
    const track = colour(palette['component-switch-fill']);
    const veil = colour(palette['component-card-veil-color']);
    const card = colour(tokens.component['card-fill-hi']);
    const thumb = colour(palette['component-switch-knob']);
    expect(contrast(edge, thumb), 'unchecked thumb edge against thumb').toBeGreaterThanOrEqual(3);
    for (const ground of ambientGrounds(palette)) {
      for (const surface of [ground, over(veil, over(card, ground))]) {
        expect(contrast(edge, surface), 'switch edge against surroundings').toBeGreaterThanOrEqual(3);
        expect(contrast(edge, over(track, surface)), 'unchecked thumb edge against track').toBeGreaterThanOrEqual(3);
      }
    }
  }
});

it('keeps catalogue labels readable on fixed dark overlays', () => {
  const legacy = readFileSync(join(process.cwd(), 'src/tokens.css'), 'utf8');
  const ink = colour(tokens.component['cover-ink']);
  const white = colour('#ffffff');
  for (const [file, selector, background] of [
    ['catalogue/preview-license.css', 'ogm-preview-license', 'catalogue-dark-overlay'],
    ['catalogue/audio-preview.css', 'ogm-audio-license', 'catalogue-dark-overlay'],
    ['glass-asset-flag.css', 'ogm-asset-flag', 'catalogue-panel-fill'],
    ['glass-asset-flag.css', 'ogm-asset-flag-game', 'catalogue-flag-tile'],
  ] as const) {
    const css = readFileSync(join(process.cwd(), 'src/components/glass', file), 'utf8');
    const rule = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]+)\\}`))?.[1];
    expect(rule).toContain(`background: var(--${background})`);
    expect(rule).toContain('color: var(--ogm-component-cover-ink)');
    const fill = legacy.match(new RegExp(`--${background}:\\s*([^;]+)`))?.[1];
    expect(contrast(ink, over(colour(fill!), white)), selector).toBeGreaterThanOrEqual(4.5);
  }
  const browser = readFileSync(join(process.cwd(), 'src/components/glass/asset-browser/asset-browser.css'), 'utf8');
  expect(browser).toMatch(
    /\.ogm-glass-segmented\[data-variant='catalogue'\] > button:not\(\[aria-pressed='true'\]\)\s*\{[^}]*color: var\(--ogm-component-cover-ink\)/,
  );
});

it('uses a theme-aware fill for catalogue preview controls', () => {
  const animation = readFileSync(join(process.cwd(), 'src/components/glass/catalogue/animation-preview.css'), 'utf8');
  const audio = readFileSync(join(process.cwd(), 'src/components/glass/catalogue/audio-preview.css'), 'utf8');
  expect(animation.match(/\.ogm-animation-controls \.ogm-glass-button\.ogm-embedded\s*\{([^}]+)\}/)?.[1]).toContain(
    'background: var(--ogm-component-catalogue-control-fill)',
  );
  expect(audio.match(/\.compact \.ogm-audio-list-row \.ogm-glass-button\s*\{([^}]+)\}/)?.[1]).toContain(
    'background: var(--ogm-component-catalogue-control-fill)',
  );
  expect(tokens.themes.light['component-catalogue-control-fill']).toBe('var(--ogm-component-button-fill)');
});

it('keeps interactive asset pack labels at full contrast', () => {
  const css = readFileSync(join(process.cwd(), 'src/routes/game/asset-scope/asset-scope.css'), 'utf8');
  expect(css).not.toMatch(/\.scope-(?:card|pack)\s*\{[^}]*opacity:/);
  expect(css).toMatch(/\.scope-pack:not\(\.is-in\) \.scope-pack-row > img\s*\{[^}]*opacity:/);
  expect(css.match(/\.scope-pack-row \.scope-count\s*\{([^}]+)\}/)?.[1]).toContain(
    'color: var(--ogm-component-card-muted)',
  );
});

it('uses the shared card material for review and command cards', () => {
  const reviews = readFileSync(join(process.cwd(), 'src/features/commands-inbox/review-glass.css'), 'utf8');
  const chat = readFileSync(join(process.cwd(), 'src/features/build-chat/chat.css'), 'utf8');
  const reviewCards = reviews.match(/\.review-deck-card,\s*\.review-row-link\s*\{([^}]+)\}/)?.[1];
  const commandCard = chat.match(/\.build-chat-row\.command\s*\{([^}]+)\}/)?.[1];
  for (const rule of [reviewCards, commandCard]) {
    expect(rule).toContain('var(--ogm-component-card-fill)');
    expect(rule).toContain('color: var(--ogm-component-card-ink)');
  }
});

it('keeps review swipe text readable on the fixed dark drag surface', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/reviews.css'), 'utf8');
  const legacy = readFileSync(join(process.cwd(), 'src/tokens.css'), 'utf8');
  const rule = css.match(/\.studio-review-row\[data-swipe\] \.game-menu-rev\s*\{([^}]+)\}/)?.[1];
  expect(rule).toContain('background: var(--reviews-art-8)');
  expect(rule).toContain('color: var(--ogm-component-cover-ink)');
  const fill = legacy.match(/--reviews-art-8:\s*([^;]+)/)?.[1];
  const ink = colour(tokens.component['cover-ink']);
  expect(contrast(ink, over(colour(fill!), colour('#ffffff')))).toBeGreaterThanOrEqual(4.5);
});

it('keeps legacy accent labels on the dark ink token in both themes', () => {
  for (const file of [
    'src/app/chrome.css',
    'src/app/reviews.css',
    'src/features/build-chat/chat.css',
    'src/features/game-menu/family/menu-family.css',
  ]) {
    const css = readFileSync(join(process.cwd(), file), 'utf8');
    expect(css, file).not.toMatch(/color:\s*var\(--night\)/);
  }
});

it('keeps live voice icons legible against the orange fill', () => {
  const css = readFileSync(join(process.cwd(), 'src/tokens.css'), 'utf8');
  const orange = css.match(/--orange:\s*(#[0-9a-fA-F]{6})/)?.[1];
  expect(orange).toBeDefined();
  expect(contrast(colour(tokens.color.ink.dark.$value), colour(orange!))).toBeGreaterThanOrEqual(3);
  for (const file of ['src/routes/review/review-screen.css', 'src/features/commands-inbox/question-session.css']) {
    expect(readFileSync(join(process.cwd(), file), 'utf8'), file).not.toMatch(/color:\s*var\(--night-2\)/);
  }
});

it('uses contrast-safe ink for selected Asset Browser controls', () => {
  const css = readFileSync(join(process.cwd(), 'src/components/glass/asset-browser/asset-browser.css'), 'utf8');
  const mode = css.match(/\.asset-browser-context \.ogm-glass-segmented > button\[aria-pressed='true'\]\s*\{([^}]+)\}/);
  const facet = css.match(/\.asset-browser-facets \.ogm-glass-button\[aria-pressed='true'\]\s*\{([^}]+)\}/);
  const sort = css.match(/\.asset-browser-tools \.asset-browser-sort-order\s*\{[^}]+\}/g)?.at(-1);
  expect(mode?.[1]).toContain('color: var(--ogm-ink-dark)');
  expect(facet?.[1]).toContain('color: var(--ogm-component-catalogue-chip-selected-ink)');
  expect(sort).toContain('color: var(--ogm-component-catalogue-chip-selected-ink)');
  expect(
    contrast(colour(tokens.color.ink.dark.$value), colour(tokens.color.role.working.$value)),
  ).toBeGreaterThanOrEqual(4.5);
});

it('keeps on-accent icons and labels independent of the page surface', () => {
  for (const file of [
    'src/routes/game/edit-workspace.css',
    'src/routes/game/game-prototype.css',
    'src/routes/new/new.css',
  ]) {
    expect(readFileSync(join(process.cwd(), file), 'utf8'), file).not.toMatch(/color:\s*var\(--surface-deep\)/);
  }
});

it('keeps the game menu foreground readable on the light backdrop', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/chrome.css'), 'utf8');
  const pauseCss = readFileSync(join(process.cwd(), 'src/routes/game/pause-menu.css'), 'utf8');
  expect(css).toMatch(/\.studio-menu-button\[data-game-play='true'\]\s*\{[^}]*color:\s*var\(--ogm-ink-ink\)/);
  expect(css).toMatch(/\.studio-menu-job-state\s*\{[^}]*color:\s*var\(--ogm-ink-ink\)/);
  expect(pauseCss).toMatch(/\.platform-pause-dialog \.menu-circle\s*\{[^}]*color:\s*var\(--ogm-ink-ink\)/);
  const ink = colour(tokens.themes.light['ink-ink']);
  for (const palette of [tokens.themes.light, tokens.themes.prism]) {
    const [r, g, b, alpha] = colour(palette['ground-night-2']);
    expect(contrast(ink, [r, g, b, alpha])).toBeGreaterThanOrEqual(3);
    for (const game of [colour('#000000'), colour('#ffffff')]) {
      expect(contrast(ink, over([r, g, b, 0.85], game))).toBeGreaterThanOrEqual(3);
    }
  }
});

it('keeps light-theme legacy accent text readable on a paper surface', () => {
  const css = readFileSync(join(process.cwd(), 'src/tokens.css'), 'utf8');
  const light = tokens.themes.light;
  const grounds = [...ambientGrounds(light), ...ambientGrounds({ ...light, ...tokens.themes.prism })];
  const ink = colour(light['ink-ink']);
  const paper = colour('rgba(255,255,255,.55)');
  for (const name of ['red', 'green', 'yellow', 'blue', 'orange']) {
    const accent = css.match(new RegExp(`--${name}-b:\\s*(#[0-9a-fA-F]{6})`))?.[1];
    expect(accent, name).toBeDefined();
    expect(css).toContain(`--${name}-ink: color-mix(in oklab, var(--${name}-b) 18%, var(--ogm-ink-ink))`);
    const foreground = mixOklab(colour(accent!), ink, 0.18);
    for (const bg of grounds) expect(contrast(foreground, over(paper, bg)), name).toBeGreaterThanOrEqual(4.5);
  }
  for (const bg of grounds) expect(contrast(colour(light['role-focus']), over(paper, bg))).toBeGreaterThanOrEqual(4.5);
});

it('derives the app backdrop glows from the shared theme tokens', () => {
  const css = readFileSync(join(process.cwd(), 'src/components/glass/ambient.css'), 'utf8');
  for (const [palette, glows] of ['a', 'b', 'c'].map((name, index) => [name, glowPalettes[index]!] as const)) {
    const name = `backdrop-palette-${palette}`;
    expect(css).toContain(`background-image: var(--ogm-component-${name})`);
    for (const index of glows) expect(tokens.component[name]).toContain(`var(--ogm-glow-${index})`);
  }
});

it('uses contrasting ink for the review progress arc', () => {
  const css = readFileSync(join(process.cwd(), 'src/features/commands-inbox/review-glass.css'), 'utf8');
  expect(css).toMatch(/\.review-row-progress circle \+ circle\s*\{\s*stroke: var\(--yellow-ink\)/);
});
