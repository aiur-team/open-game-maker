import type { Font } from '@ogm/contracts';

export type FontFace = { ref: string; font: Font };

export type FontFamily = {
  family: string;
  categories: NonNullable<Font['categories']>;
  faces: Array<{ ref: string; style: string; weight?: number; weight_range?: number[]; italic: boolean }>;
  /** The creator can switch between regular and bold: the family has an upright face under 600 and one at 600+. */
  bold: boolean;
  /** The creator can switch between upright and italic. */
  italic: boolean;
  /** Bold and italic together: an italic face at 600+. */
  bold_italic: boolean;
};

const BOLD = 600;

function weights(font: Font): [number, number] {
  const [min, max] = font.weight_range ?? [font.weight ?? 400, font.weight ?? 400];
  return [min!, max!];
}

/** Groups measured faces into families and says which style toggles each family can offer. */
export function fontFamilies(faces: FontFace[]): FontFamily[] {
  const byFamily = new Map<string, FontFace[]>();
  for (const face of faces) byFamily.set(face.font.family, [...(byFamily.get(face.font.family) ?? []), face]);
  return [...byFamily.entries()]
    .map(([family, members]) => {
      const upright = members.filter((face) => !face.font.italic).map((face) => weights(face.font));
      const slanted = members.filter((face) => face.font.italic).map((face) => weights(face.font));
      const hasLight = (range: Array<[number, number]>) => range.some(([min]) => min < BOLD);
      const hasBold = (range: Array<[number, number]>) => range.some(([, max]) => max >= BOLD);
      // A bold italic reads differently from the roman; the family is filed by its base face.
      const base = [...members].sort(
        (a, b) =>
          Number(a.font.italic === true) - Number(b.font.italic === true) ||
          Math.abs((a.font.weight ?? 400) - 400) - Math.abs((b.font.weight ?? 400) - 400),
      )[0]!;
      const categories = base.font.categories ?? [];
      return {
        family,
        categories,
        faces: members.map(({ ref, font }) => ({
          ref,
          style: font.style,
          ...(font.weight ? { weight: font.weight } : {}),
          ...(font.weight_range ? { weight_range: font.weight_range } : {}),
          italic: font.italic === true,
        })),
        bold: hasLight(upright) && hasBold(upright),
        italic: upright.length > 0 && slanted.length > 0,
        bold_italic: upright.length > 0 && hasBold(slanted),
      };
    })
    .sort((a, b) => a.family.localeCompare(b.family));
}
