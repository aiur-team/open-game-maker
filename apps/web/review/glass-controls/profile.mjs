import sharp from 'sharp';
import path from 'node:path';

// Always score a capture generated from the current workspace.
await import('./matched-capture.mjs');

// Measure the strongest edge deviation from the interior around a rounded rectangle.
const cases = [
  [
    'dark-close-markup-share.jpg',
    'dark',
    [
      [35, 36, 145, 145],
      [35, 218, 145, 299],
    ],
  ],
  [
    'dark-toolbar-stack.jpg',
    'dark',
    [
      [21, 12, 146, 144],
      [21, 193, 146, 144],
      [21, 373, 146, 299],
      [21, 781, 146, 618],
    ],
  ],
  ['dark-address-bar.jpg', 'dark', [[27, 38, 1004, 144]]],
  [
    'light-address-bar-tabs.png',
    'light',
    [
      [70, 226, 1005, 146],
      [1181, 64, 146, 309],
    ],
  ],
  [
    'light-back-progress-more.jpg',
    'light',
    [
      [26, 35, 146, 146],
      [26, 215, 146, 146],
      [26, 395, 146, 146],
    ],
  ],
];
const refRoot = 'assets-local/review/glass-refs-20261129';
const renderRoot = path.join(process.env.TMPDIR, 'glass-matched');
function boundary(w, h, angle) {
  const r = Math.min(w, h) / 2;
  const dx = Math.sin(angle),
    dy = -Math.cos(angle);
  const inside = (t) => {
    const x = Math.max(Math.abs(dx * t) - (w / 2 - r), 0);
    const y = Math.max(Math.abs(dy * t) - (h / 2 - r), 0);
    return x * x + y * y <= r * r;
  };
  let lo = 0,
    hi = Math.hypot(w, h);
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (inside(m)) lo = m;
    else hi = m;
  }
  return lo;
}
async function profile(file, [x, y, w, h], mode) {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const at = (a, b) =>
    data[
      Math.max(0, Math.min(info.height - 1, Math.round(b))) * info.width +
        Math.max(0, Math.min(info.width - 1, Math.round(a)))
    ];
  const cx = x + w / 2,
    cy = y + h / 2;
  // Sample fill near the edge to avoid glyphs and text, independently at each angle.
  const raw = Array.from({ length: 24 }, (_, k) => {
    const a = (2 * Math.PI * k) / 24,
      dx = Math.sin(a),
      dy = -Math.cos(a),
      r = boundary(w, h, a);
    const fill = at(cx + dx * (r - 18), cy + dy * (r - 18));
    const samples = Array.from({ length: 13 }, (_, i) => at(cx + dx * (r + i - 9), cy + dy * (r + i - 9)));
    return Math.max(0, mode === 'dark' ? Math.max(...samples) - fill : fill - Math.min(...samples));
  });
  // Smooth neighbouring angular samples to reduce pixel-grid and JPEG quantisation noise.
  return raw.map((value, i) => (raw[(i + 23) % 24] + 2 * value + raw[(i + 1) % 24]) / 4);
}
function correlation(a, b) {
  const ma = a.reduce((s, v) => s + v, 0) / a.length,
    mb = b.reduce((s, v) => s + v, 0) / b.length;
  const numerator = a.reduce((s, v, i) => s + (v - ma) * (b[i] - mb), 0);
  const denominator = Math.sqrt(a.reduce((s, v) => s + (v - ma) ** 2, 0) * b.reduce((s, v) => s + (v - mb) ** 2, 0));
  return denominator ? numerator / denominator : 0;
}
let failed = false;
for (const [name, mode, boxes] of cases) {
  for (const [index, box] of boxes.entries()) {
    const ref = await profile(path.join(refRoot, name), box, mode);
    const render = await profile(path.join(renderRoot, `${path.parse(name).name}-render.png`), box, mode);
    const score = correlation(ref, render);
    const modulation = (p) => (Math.max(...p) - Math.min(...p)) / Math.max(Math.max(...p), 1);
    const gap = Math.abs(modulation(ref) - modulation(render));
    const pass = score >= 0.8 && gap <= 0.25;
    console.log(
      `${name} control ${index}: correlation ${score.toFixed(3)}, modulation gap ${gap.toFixed(3)} ${pass ? 'PASS' : 'FAIL'}\n  ref ${ref.join(',')}\n  render ${render.join(',')}`,
    );
    if (!pass) failed = true;
  }
}
process.exitCode = failed ? 1 : 0;
