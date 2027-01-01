/** The texts a person changed, by the id of the line. The value of a `lines` control. */
export type ChangedLines = Readonly<Record<string, ChangedLine>>;
/** Who says it is kept for when the build no longer has the line. Nobody says a hint. */
export type ChangedLine = string | Readonly<{ text: string; speaker?: string }>;

export const textOf = (line: ChangedLine | undefined): string | undefined =>
  typeof line === 'object' ? line.text : line;
export const speakerOf = (line: ChangedLine | undefined): string | undefined =>
  typeof line === 'object' ? line.speaker : undefined;

const BREAKS = /[^\S\n\r\u2028\u2029]*[\n\r\u2028\u2029]\s*/g;
const HALF_A_CHARACTER = /[\uD800-\uDBFF]$/;

/** What may stand in the field while it is written: one line, no longer than `max`. */
export function oneLine(text: string, max: number): string {
  const line = text.replace(BREAKS, ' ');
  return line.length <= max ? line : line.slice(0, max).replace(HALF_A_CHARACTER, '');
}

/** The same as it is kept, in the way `validateValue` wants it. */
export const cleanLine = (text: string, max: number): string => oneLine(text.trim(), max).trim();

/**
 * All changed lines after one of them got a new text. An empty one goes back to the game's own text, as does one that
 * says the same as it. The value of a `lines` control is always sent whole, so the others have to come along.
 */
export function withLine(
  changed: ChangedLines,
  id: string,
  text: string,
  own?: string,
  speaker?: string,
): ChangedLines {
  const others = Object.fromEntries(Object.entries(changed).filter(([other]) => other !== id));
  if (text === '' || text === own) return others;
  if (text === textOf(changed[id])) return changed;
  return { ...others, [id]: speaker ? { text, speaker } : text };
}

/** The places a game fills in, such as `{name}`, each once and as written. */
export const tokensOf = (text: string): string[] => [...new Set(text.match(/\{[^{}\s]+\}/g))];
