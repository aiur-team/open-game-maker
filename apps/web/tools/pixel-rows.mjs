const SHADOW = /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)px (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;
const split = (rim) => rim.split(/,\s*(?![^(]*\))/);
const px = (value) => (Number(value) ? `${value}px` : '0');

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
