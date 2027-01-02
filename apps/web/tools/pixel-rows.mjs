const SHADOW =
  /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)(?:px)? (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;
const split = (rim) => rim.split(/,\s*(?![^(]*\))/);
const px = (value) => (Math.abs(value) < 0.001 ? '0' : `${Number(value.toFixed(3))}px`);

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
 * The glass edge for Safari's engine at pixel density 2 or 3. It rounds every shadow to whole pixels, so a thin line is
 * only a few rows of pixels, and blurring it is the costliest part of the edge: here each row is a hard shadow of the
 * strength the blur gives it. The wide soft shadows stay. At density 3 the engine leaves out a shadow without any blur,
 * depending on where the part lies; a hundredth of a pixel draws the same row everywhere at the same cost.
 */
export function pixelRows(rim, density) {
  const hard = density === 3 ? '0.01px' : '0';
  /* A row fainter than this is not seen; at density 3 the rows are thinner, so more of them are that faint. */
  const faint = density === 3 ? 0.03 : 0.012;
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
        if (light < faint) break;
        rows.unshift([(row + 1) / density, light]);
      }
      let sum = 0;
      return rows.map(([width, light]) => {
        const added = 1 - (1 - light) / (1 - sum);
        sum = light;
        return `inset ${px(snap(x))} ${px(snap(y))} ${hard} ${px(width - offset)} rgba(${parts[5]}, ${Number(added.toFixed(3))})`;
      });
    })
    .join(', ');
}

/**
 * The same edge in three parts, for a big card: the engine's work for a shadow grows with the whole surface it lies in,
 * however thin the line. So the lines at the top and the bottom get a low strip each, and the sides between the strips
 * are painted as the columns of pixels that their shadows give.
 */
export function edgeParts(rim, density) {
  const shadows = split(pixelRows(rim, density)).map((shadow) => ({ shadow, parts: SHADOW.exec(shadow) }));
  const [side, top, bottom] = [(x) => x !== 0, (x, y) => y > 0, (x, y) => y < 0].map((match) =>
    shadows.filter(({ parts }) => match(Number(parts[1]), Number(parts[2]))),
  );
  const left = side.filter(({ parts }) => Number(parts[1]) > 0);
  const [color] = left.map(({ parts }) => parts[5]);
  const widths = left.map(({ parts }) => Math.round((Number(parts[1]) + Number(parts[4])) * density));
  const count = Math.max(...widths);
  const at = (column) => px(column / density);
  const columns = Array.from({ length: count }, (_, column) => {
    const clear = left.reduce(
      (rest, { parts }, index) => (widths[index] > column ? rest * (1 - Number(parts[6])) : rest),
      1,
    );
    return `rgba(${color}, ${Number((1 - clear).toFixed(3))}) ${at(column)} ${at(column + 1)}`;
  }).join(', ');
  const sides = (place, height) =>
    `linear-gradient(to right, ${columns}) left ${place} / ${at(count)} ${height} no-repeat, linear-gradient(to left, ${columns}) right ${place} / ${at(count)} ${height} no-repeat`;
  const list = (...groups) => groups.flatMap((group) => group.map(({ shadow }) => shadow)).join(', ');
  return {
    top: list(top, side),
    bottom: list(bottom, side),
    sides: sides('top', '100%'),
    /* For a part that has no layer of its own for the sides: in its background, between two strips of 28px. */
    between: sides('0 top 28px', 'calc(100% - 56px)'),
  };
}
