// The colours behind the page: slow, soft clouds that circle at their own pace, light, dark and contrasting, over the
// rainbow of the sections. One tiny picture lies behind the whole page (about 48 pixels wide) and the browser smooths it, so
// it scrolls with the page, and only the rows in view are painted again, ten times a second.
type Rgb = [number, number, number];
type Cloud = {
  color: Rgb;
  strength: number;
  center: [number, number];
  orbit: [number, number];
  size: [number, number];
  phase: number;
  speed: number;
};

const FRAME_MS = 100;
/** A cloud ends this many times its size from its middle. */
const REACH = 1.6;
const main = document.getElementById('main')!;
const sections = [...main.querySelectorAll<HTMLElement>('.hv-sec')];
const canvas = document.createElement('canvas');
canvas.className = 'hv-flow';
canvas.ariaHidden = 'true';
/* Kept in ordinary memory: handing so small a picture to the graphics chip costs more than painting it. */
const context = canvas.getContext('2d', { willReadFrequently: true })!;
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** How much of the page one pixel covers. */
let cell = 16;
let bands: { middle: number; color: Rgb }[] = [];
let clouds: Cloud[] = [];
let light = new Float32Array(0);

/** The same clouds on every visit, so the page looks as it was approved. */
function dice(seed: number) {
  let state = seed;
  return (from: number, to: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return from + (state / 2 ** 32) * (to - from);
  };
}
const parse = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * t) as Rgb;

function plan() {
  const width = main.clientWidth;
  const height = main.scrollHeight;
  cell = Math.max(14, width / 48);
  canvas.width = Math.ceil(width / cell);
  canvas.height = Math.ceil(height / cell);
  light = new Float32Array(canvas.width * canvas.height * 4);
  const dark = document.documentElement.dataset.theme === 'dark';
  bands = sections.map((section) => ({
    middle: section.offsetTop + section.offsetHeight / 2,
    color: parse(getComputedStyle(section).getPropertyValue('--own').trim()),
  }));
  const roll = dice(3747);
  clouds = bands.flatMap(({ color }, index) => {
    const section = sections[index]!;
    const near = (step: number) => bands[Math.min(bands.length - 1, Math.max(0, index + step))]!.color;
    const across = bands[(index + 5) % bands.length]!.color;
    const kinds: [Rgb, number][] = [
      [mix(color, dark ? near(1) : [255, 250, 236], dark ? 0.2 : 0.62), 0.75],
      [mix(color, dark ? [8, 7, 14] : [120, 60, 70], dark ? 0.62 : 0.3), 0.6],
      [mix(color, [255, 214, 150], dark ? 0.2 : 0.4), 0.5],
      [near(-1), 0.7],
      [near(1), 0.7],
      [across, dark ? 0.55 : 0.42],
    ];
    return kinds.map(([tint, strength]) => ({
      color: tint,
      strength,
      center: [roll(0, width), section.offsetTop + roll(0, section.offsetHeight)] as [number, number],
      orbit: [roll(0.12, 0.34) * width + 40, roll(80, 240)] as [number, number],
      size: [roll(0.24, 0.42) * width + 90, roll(170, 380)] as [number, number],
      phase: roll(0, Math.PI * 2),
      speed: ((Math.PI * 2) / roll(45, 130)) * (roll(0, 1) < 0.5 ? -1 : 1),
    }));
  });
}

/** Paints the rows between two heights of the page as they are at `time` (seconds). Runs often: it makes no garbage. */
function paint(time: number, top: number, bottom: number) {
  const from = Math.max(0, Math.floor(top / cell));
  const rows = Math.min(canvas.height, Math.ceil(bottom / cell)) - from;
  if (rows <= 0) return;
  const { width } = canvas;
  const image = context.createImageData(width, rows);
  const pixels = image.data;
  let band = 0;
  for (let row = 0; row < rows; row += 1) {
    const y = (from + row + 0.5) * cell;
    for (let column = 0; column < width; column += 1) {
      const x = (column + 0.5) * cell;
      const at = y + 150 * Math.sin(x / 520 + y / 640 + time * 0.05) + 90 * Math.sin(x / 210 - y / 390 - time * 0.037);
      while (band < bands.length - 2 && bands[band + 1]!.middle < at) band += 1;
      while (band > 0 && bands[band]!.middle > at) band -= 1;
      const [before, after] = [bands[band]!, bands[band + 1]!];
      const share = Math.min(1, Math.max(0, (at - before.middle) / (after.middle - before.middle)));
      const eased = share * share * (3 - 2 * share);
      const pixel = (row * width + column) * 4;
      for (let i = 0; i < 3; i += 1) light[pixel + i] = before.color[i]! + (after.color[i]! - before.color[i]!) * eased;
    }
  }
  for (const { center, orbit, size, phase, speed, color, strength } of clouds) {
    const turn = phase + speed * time;
    const middle = center[1] + Math.sin(turn) * orbit[1];
    const reach = Math.max(size[0], size[1]) * REACH;
    const first = Math.max(0, Math.floor((middle - reach) / cell) - from);
    const end = Math.min(rows, Math.ceil((middle + reach) / cell) - from);
    if (first >= end) continue;
    const across = center[0] + Math.cos(turn) * orbit[0];
    const [cos, sin] = [Math.cos(turn * 0.7), Math.sin(turn * 0.7)];
    for (let row = first; row < end; row += 1) {
      const dy = (from + row + 0.5) * cell - middle;
      for (let column = 0; column < width; column += 1) {
        const dx = (column + 0.5) * cell - across;
        const along = (dx * cos + dy * sin) / size[0];
        const beside = (dy * cos - dx * sin) / size[1];
        const rest = 1 - (along * along + beside * beside) / (REACH * REACH);
        if (rest <= 0) continue;
        const weight = strength * rest * rest * rest;
        const pixel = (row * width + column) * 4;
        for (let i = 0; i < 3; i += 1) light[pixel + i]! += (color[i]! - light[pixel + i]!) * weight;
      }
    }
  }
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = light[i]!;
    pixels[i + 1] = light[i + 1]!;
    pixels[i + 2] = light[i + 2]!;
    pixels[i + 3] = 255;
  }
  context.putImageData(image, 0, from);
}

const all = () => paint(performance.now() / 1000, 0, main.scrollHeight);
let last = 0;
function tick(at: number) {
  if (still.matches) return;
  if (at - last > FRAME_MS) {
    last = at;
    const top = scrollY - main.offsetTop;
    paint(at / 1000, top - 240, top + innerHeight + 240);
  }
  requestAnimationFrame(tick);
}

const button = document.getElementById('theme')!;
const root = document.documentElement;
const press = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
button.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('ogm-site-theme', root.dataset.theme);
  press();
  plan();
  all();
});
press();
new ResizeObserver(() => {
  plan();
  all();
}).observe(main);
still.addEventListener('change', () => requestAnimationFrame(tick));
plan();
all();
main.prepend(canvas);
requestAnimationFrame(tick);
