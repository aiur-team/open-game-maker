/* The hard shadows that stand for each blurred one of `component.rim`, in its order and from the inside out: how far
   each reaches past the edge of the blurred one, in px, and its share of that one's strength. The bright lines (rows 1,
   3, 5 and 6) were fitted in Chrome at pixel densities 2 and 3. In the wide blurs the inner steps are the faintest, or
   they show as a second line on dark ground. e2e/glass-edge.spec.ts measures the sum. */
// prettier-ignore
const STEPS = [
  [[0.41, 0.405], [-0.08, 0.351], [-0.48, 0.204]],
  [[1.71, 0.087], [1.03, 0.13], [0.51, 0.174], [0.05, 0.174], [-0.45, 0.217], [-1.23, 0.217]],
  [[0.18, 0.468], [-0.21, 0.506]],
  [[2.4, 0.087], [1.44, 0.13], [0.72, 0.174], [0.08, 0.174], [-0.63, 0.217], [-1.73, 0.217]],
  [[0.09, 0.82]],
  [[0.09, 0.82]],
  [[2.77, 0.167], [1.18, 0.222], [-0.14, 0.278], [-1.93, 0.333]],
  [[1.86, 0.214], [0.41, 0.357], [-1.19, 0.429]],
];
const SHADOW = /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)px (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;
const split = (rim) => rim.split(/,\s*(?![^(]*\))/);
const px = (value) => (Number(value) ? `${value}px` : '0');

/**
 * The glass edge without blur, for Chrome's engine on sharp screens. It blurs each shadow of each piece of glass anew
 * whenever that is drawn: one picture of the editor took 1.8 times as long without a graphics card. Safari's engine
 * rounds hard shadows to whole pixels (see pixelRows), and the pixels of a plain monitor are too coarse for steps.
 */
export function hardShadows(rim) {
  const shadows = split(rim);
  if (shadows.length !== STEPS.length)
    throw new Error(`the glass edge has ${STEPS.length} shadows, not ${shadows.length}`);
  return shadows
    .flatMap((shadow, index) => {
      const parts = SHADOW.exec(shadow.trim());
      if (!parts) throw new Error(`not a shadow of the glass edge: ${shadow}`);
      const [, x, y, , spread, color, alpha] = parts;
      let share = 0;
      let sum = 0;
      return STEPS[index].flatMap(([reach, part]) => {
        // Each step adds what brings the light so far to its share.
        share += part;
        const next = Math.min(1, Number(alpha) * share);
        const added = 1 - (1 - next) / (1 - sum);
        sum = next;
        const width = Number(spread) + reach;
        // A step that ends outside the part draws nothing.
        if (width + Math.max(Math.abs(x), Math.abs(y)) <= 0) return [];
        return `inset ${px(x)} ${px(y)} 0 ${Number(width.toFixed(2))}px rgba(${color}, ${Number(added.toFixed(3))})`;
      });
    })
    .join(', ');
}

/** How much of a blurred edge is left `z` standard deviations inside it (Abramowitz and Stegun 26.2.17). */
function covered(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail =
    0.3989423 *
    Math.exp((-z * z) / 2) *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - tail : tail;
}

/**
 * The glass edge for Safari's engine at pixel density 2. It rounds every shadow to whole pixels, so a thin line is only
 * a few rows of pixels, and blurring it is the costliest part of the edge: here each row is a hard shadow of the
 * strength the blur gives it. The wide soft shadows stay. At density 3 the engine leaves out some hard shadows,
 * depending on where the part lies, so there the blur must stay.
 */
export function pixelRows(rim) {
  const density = 2;
  const snap = (value) => Math.round(value * density) / density;
  return split(rim)
    .flatMap((shadow) => {
      const parts = SHADOW.exec(shadow.trim());
      if (!parts) throw new Error(`not a shadow of the glass edge: ${shadow}`);
      const [x, y, blur, spread, alpha] = [1, 2, 3, 4, 6].map((index) => Number(parts[index]));
      if (blur > 1) return [shadow.trim()];
      const offset = Math.abs(snap(x) || snap(y));
      const rows = [];
      for (let row = 0; ; row++) {
        const light = alpha * covered((offset + snap(spread) - (row + 0.5) / density) / (blur / 2));
        if (light < 0.012) break;
        rows.unshift([(row + 1) / density, light]);
      }
      let sum = 0;
      return rows.map(([width, light]) => {
        const added = 1 - (1 - light) / (1 - sum);
        sum = light;
        return `inset ${px(snap(x))} ${px(snap(y))} 0 ${px(width - offset)} rgba(${parts[5]}, ${Number(added.toFixed(3))})`;
      });
    })
    .join(', ');
}
