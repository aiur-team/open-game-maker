/* The leading and second light of each gradient in glass-work-card-gradients.css, where `warm` and `cool` are both `sun`:
   beside a progress bar they can be the same colour. */
const LIGHTS = [
  ['plum', 'sun'],
  ['rose', 'pink'],
  ['sun', 'plum'],
  ['pink', 'violet'],
  ['violet', 'rose'],
  ['sun', 'pink'],
  ['plum', 'sun'],
  ['rose', 'sun'],
  ['sun', 'violet'],
  ['pink', 'sun'],
  ['violet', 'pink'],
  ['sun', 'rose'],
] as const;

const STYLES = ['glow', 'silk', 'dawn', 'aurora', 'halo', 'beams', 'horizon', 'bokeh'] as const;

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
 * that has a picture. Neighbours never share a style or a leading colour: under a row it would match, a row takes its
 * id's second style, or keeps its two colours and lets the second one lead.
 */
export function placeholderLooks(ids: (string | undefined)[]): (PlaceholderLook | undefined)[] {
  let above: { style: string; lead: string } | undefined;
  return ids.map((id) => {
    if (id === undefined) {
      above = undefined;
      return undefined;
    }
    const pair = colours(id);
    const [lead, second] = LIGHTS[pair]!;
    const turned = lead === above?.lead;
    const hash = styleHash(id);
    const first = hash % STYLES.length;
    const spare = (first + 1 + (Math.floor(hash / STYLES.length) % (STYLES.length - 1))) % STYLES.length;
    const style = STYLES[STYLES[first] === above?.style ? spare : first]!;
    above = { style, lead: turned ? second : lead };
    return { 'data-fallback': pair, 'data-style': style, ...(turned && { 'data-turned': true }) };
  });
}
