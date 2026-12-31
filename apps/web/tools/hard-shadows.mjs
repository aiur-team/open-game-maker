/* How many hard shadows stand for each blurred one of `component.rim`, in its order. More steps show no difference. */
const STEPS = [3, 5, 3, 5, 2, 2, 3, 2];
/* Half steps of the normal curve: how many sigmas from the edge of a blur its share `p` is reached. */
const SHARES = {
  2: [-0.674, 0.674],
  3: [-0.967, 0, 0.967],
  5: [-1.282, -0.524, 0, 0.524, 1.282],
};
const px = (value) => (Number(value) ? `${value}px` : '0');
const SHADOW = /^inset (-?[\d.]+)(?:px)? (-?[\d.]+)(?:px)? ([\d.]+)px (-?[\d.]+)px rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;

/**
 * The glass edge without blur. The browser blurs each shadow of each piece of glass every time it draws it, which makes
 * the editor half again as slow without a graphics card. A blur this small looks the same as a few hard steps: each
 * step lies where the blur has reached its share, and adds what brings the sum to that share.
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
      return shares.map((sigmas, step) => {
        const next = (Number(alpha) * (step + 1)) / shares.length;
        const added = 1 - (1 - next) / (1 - sum);
        sum = next;
        // The faintest step reaches furthest in. The blur's sigma is half its radius.
        const reach = Number(spread) - sigmas * (Number(blur) / 2);
        return `inset ${px(x)} ${px(y)} 0 ${Number(reach.toFixed(2))}px rgba(${color}, ${Number(added.toFixed(3))})`;
      });
    })
    .join(', ');
}
