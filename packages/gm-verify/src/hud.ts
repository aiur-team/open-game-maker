/** Live HUD readability and host-zone rules (gm-ui-hud accessibility floors), in shell-page CSS pixels. */
export type HudRect = { left: number; top: number; width: number; height: number };
export type HudText = {
  text: string;
  rect: HudRect;
  fontPx: number;
  bold: boolean;
  /** Text colour as [r, g, b, a]; null when the browser reports a colour space this check cannot read. */
  color: number[] | null;
  /** Background colours from the text down, nearest first, up to the first opaque one. */
  layers: number[][];
  /** Whether an opaque background was reached; if not, the scene shows through and the worst case is judged. */
  opaque: boolean;
  /** Text shadow, stroke, an image plate or a backdrop blur: contrast is then left to the stills. */
  outlined: boolean;
};

export const HUD_RULES = { minTextPx: 16, minContrast: 4.5, minLargeContrast: 3 } as const;

function luminance([r, g, b]: number[]): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
}

function over(top: number[], bottom: number[]): number[] {
  const a = top[3] ?? 1;
  return [0, 1, 2].map((i) => top[i]! * a + bottom[i]! * (1 - a)).concat(1);
}

/** The lowest contrast the text can have: over black and over white when the scene shows through its plate. */
export function worstContrast(item: HudText): number | null {
  if (!item.color) return null;
  const bases = item.opaque
    ? [[0, 0, 0, 1]]
    : [
        [0, 0, 0, 1],
        [255, 255, 255, 1],
      ];
  return Math.min(
    ...bases.map((base) => {
      const background = item.layers.reduceRight((under, layer) => over(layer, under), base);
      const [lighter, darker] = [luminance(over(item.color!, background)), luminance(background)].sort((a, b) => b - a);
      return (lighter! + 0.05) / (darker! + 0.05);
    }),
  );
}

function overlaps(a: HudRect, b: HudRect): boolean {
  // One pixel of slack absorbs rounding where a HUD edge meets a control.
  return (
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) > 1
  );
}

/** One line per HUD text that is too small, too faint, or under a host control. */
export function hudProblems(texts: HudText[], zones: { name: string; rect: HudRect }[]): string[] {
  const problems: string[] = [];
  for (const item of texts) {
    const label = JSON.stringify(item.text);
    if (item.fontPx < HUD_RULES.minTextPx)
      problems.push(`text ${label} is ${item.fontPx.toFixed(1)} px, below ${HUD_RULES.minTextPx} px`);
    const large = item.fontPx >= 24 || (item.bold && item.fontPx >= 18.66);
    const floor = large ? HUD_RULES.minLargeContrast : HUD_RULES.minContrast;
    const contrast = item.outlined ? null : worstContrast(item);
    if (contrast !== null && contrast < floor)
      problems.push(
        `text ${label} contrast ${contrast.toFixed(2)}:1 is below ${floor}:1${item.opaque ? '' : ' over the scene; add a plate or outline'}`,
      );
    const zone = zones.find((candidate) => overlaps(item.rect, candidate.rect));
    if (zone) problems.push(`text ${label} is under the host's ${zone.name} control`);
  }
  return problems;
}
