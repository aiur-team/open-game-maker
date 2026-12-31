/* The leading and second colour of each gradient in glass-work-card-gradients.css, as places on the colour wheel. Beside a
   progress bar they all move clear of the bar's own colour and keep their order. */
const LIGHTS = Array.from({ length: 12 }, (_, pair) => [pair * 30, (pair * 30 + (pair % 2 ? 270 : 90)) % 360] as const);

/** How far apart two places on the wheel are, in degrees. */
const apart = (one: number, other: number) => 180 - Math.abs(Math.abs(one - other) - 180);

const STYLES = [
  'glow',
  'silk',
  'dawn',
  'aurora',
  'halo',
  'beams',
  'horizon',
  'bokeh',
  'nebula',
  'dunes',
  'mesh',
  'eclipse',
] as const;

/** The attributes glass-work-card-gradients.css paints a placeholder from. */
export type PlaceholderLook = {
  'data-fallback': number;
  'data-style': (typeof STYLES)[number];
  'data-turned'?: true;
};

const colours = (id: string) => {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 997;
  return hash % LIGHTS.length;
};

/** A second, unrelated hash (FNV-1a), so that a style is not tied to its colours. */
const styleHash = (id: string) => {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  return (hash ^ (hash >>> 15)) >>> 0;
};

/**
 * The style and colours of every row in a list, fixed by the rows' ids. Pass the ids in order, with `undefined` for a row
 * that has a picture. Neighbours never share a style, and their leading colours are at least 60 degrees apart: under a row
 * it would match, a row takes its id's second style, or keeps its two colours and lets the second one lead.
 */
export function placeholderLooks(ids: (string | undefined)[]): (PlaceholderLook | undefined)[] {
  let above: { style: string; lead: number } | undefined;
  return ids.map((id) => {
    if (id === undefined) {
      above = undefined;
      return undefined;
    }
    const pair = colours(id);
    const [lead, second] = LIGHTS[pair]!;
    const turned = above !== undefined && apart(lead, above.lead) < 60;
    const hash = styleHash(id);
    const first = hash % STYLES.length;
    const spare = (first + 1 + (Math.floor(hash / STYLES.length) % (STYLES.length - 1))) % STYLES.length;
    const style = STYLES[STYLES[first] === above?.style ? spare : first]!;
    above = { style, lead: turned ? second : lead };
    return { 'data-fallback': pair, 'data-style': style, ...(turned && { 'data-turned': true }) };
  });
}
