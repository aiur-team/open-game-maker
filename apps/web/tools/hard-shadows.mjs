/* The hard shadows that stand for each blurred one of `component.rim`, in its order and from the inside out: how far
   each reaches past the edge of the blurred one, in px, and its share of that one's strength. The numbers were fitted
   in Chrome against the blur, on circles of 40 to 60px and on a card, at pixel densities 2 and 3. */
const SIDE = [
  [0.34, 0.39],
  [-0.14, 0.492],
];
// prettier-ignore
const STEPS = [
  [[0.49, 0.331], [0, 0.367], [-0.44, 0.264]],
  [[1.3, 0.223], [0.51, 0.156], [0.08, 0.22], [-0.47, 0.2], [-2.51, 0.082]],
  [[0.28, 0.486], [-0.16, 0.463]],
  [[2.06, 0.162], [0.82, 0.216], [-0.05, 0.33], [-0.39, 0.047], [-2.74, 0.337]],
  SIDE,
  SIDE,
  [[2.89, 0.169], [1.18, 0.266], [0.19, 0.185]],
  [[1.93, 0.341], [-0.69, 0.771]],
];
const SHADOW = /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? [\d.]+px (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;
const px = (value) => (Number(value) ? `${value}px` : '0');

/**
 * The glass edge without blur, for Chrome's engine on sharp screens. It blurs each shadow of each piece of glass anew
 * whenever that is drawn: one picture of the editor took 1.8 times as long without a graphics card. Safari's engine
 * rounds hard shadows to whole pixels, and the pixels of a plain monitor are too coarse for steps: both keep the blur.
 */
export function hardShadows(rim) {
  const shadows = rim.split(/,\s*(?![^(]*\))/);
  if (shadows.length !== STEPS.length)
    throw new Error(`the glass edge has ${STEPS.length} shadows, not ${shadows.length}`);
  return shadows
    .flatMap((shadow, index) => {
      const parts = SHADOW.exec(shadow.trim());
      if (!parts) throw new Error(`not a shadow of the glass edge: ${shadow}`);
      const [, x, y, spread, color, alpha] = parts;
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
