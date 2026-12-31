/* How many hard shadows stand for each blurred one of `component.rim`, in its order: about one per pixel of a sharp
   phone screen, so that no single step shows on dark ground. */
const STEPS = [3, 8, 3, 8, 2, 2, 6, 4];
/* Where a blur has reached the middle of each of its equal shares, in sigmas from its edge. */
const SHARES = {
  2: [-0.674, 0.674],
  3: [-0.967, 0, 0.967],
  4: [-1.15, -0.319, 0.319, 1.15],
  6: [-1.383, -0.674, -0.21, 0.21, 0.674, 1.383],
  8: [-1.534, -0.887, -0.489, -0.157, 0.157, 0.489, 0.887, 1.534],
};
const SHADOW = /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)px (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;
const px = (value) => (Number(value) ? `${value}px` : '0');

/**
 * The glass edge without blur, for Chrome's engine. It blurs each shadow of each piece of glass anew whenever that is
 * drawn: one picture of the editor took 1.8 times as long without a graphics card. A blur this small looks the same as
 * a few hard steps: each lies where the blur has reached its share, and adds what brings the sum to that share.
 * Safari's engine rounds hard shadows to whole pixels, which dulls the edge, so it keeps the blur.
 */
export function hardShadows(rim) {
  const shadows = rim.split(/,\s*(?![^(]*\))/);
  if (shadows.length !== STEPS.length)
    throw new Error(`the glass edge has ${STEPS.length} shadows, not ${shadows.length}`);
  return shadows
    .flatMap((shadow, index) => {
      const parts = SHADOW.exec(shadow.trim());
      if (!parts) throw new Error(`not a shadow of the glass edge: ${shadow}`);
      const [, x, y, blur, spread, color, alpha] = parts;
      const shares = SHARES[STEPS[index]];
      let sum = 0;
      return shares.flatMap((sigmas, step) => {
        const next = (Number(alpha) * (step + 1)) / shares.length;
        const added = 1 - (1 - next) / (1 - sum);
        sum = next;
        // The faintest step reaches furthest in. The blur's sigma is half its radius.
        const reach = Number(spread) - sigmas * (Number(blur) / 2);
        // A step that ends outside the part draws nothing.
        if (reach + Math.max(Math.abs(x), Math.abs(y)) <= 0) return [];
        return `inset ${px(x)} ${px(y)} 0 ${Number(reach.toFixed(2))}px rgba(${color}, ${Number(added.toFixed(3))})`;
      });
    })
    .join(', ');
}
