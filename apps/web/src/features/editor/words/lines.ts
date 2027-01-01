import type { EditorLine } from '@ogm/contracts/browser';
import { speakerOf, textOf, tokensOf, type ChangedLines } from '@ogm/design-log/browser';

/** One text of the game, as the list shows it. */
export type LineRow = {
  id: string;
  /** What is said now. */
  text: string;
  /** What a reset brings back: the version players have, or the game's own text. Empty where nobody knows it. */
  before: string;
  /** The game's own text, where the build tells it. */
  own?: string;
  speaker?: string;
  shown?: boolean;
  changed: boolean;
  /** Its recording says other words, so it is not heard. */
  silent: boolean;
  /** The build has no such line any more. */
  gone?: boolean;
};
export type LineGroup = { title?: string; rows: readonly LineRow[] };
/** Only these lines: one speaker's, or those of the thing that was tapped. */
export type Narrowed = { speaker: string } | { thing: string; name: string; ids: readonly string[] };

/** What the game answered, with the person's changes. `found` is undefined until it has. */
export function lineRows(
  found: readonly EditorLine[] | undefined,
  changed: ChangedLines,
  shipped: ChangedLines,
): readonly LineRow[] {
  const rowOf = (id: string, line?: EditorLine): LineRow => {
    const [now, before] = [textOf(changed[id]), textOf(shipped[id])];
    /* A build that doesn't tell its own text says the changed one, which is no way back. */
    const own = line?.own ?? (line && line.text !== now ? line.text : undefined);
    const text = now ?? own ?? line?.text ?? '';
    return {
      id,
      text,
      own,
      before: before ?? own ?? '',
      speaker: (line ? line.speaker : speakerOf(changed[id])) || undefined,
      shown: line?.shown,
      changed: now !== before,
      silent: line?.voiced === true && now !== undefined && now !== own,
      gone: line ? undefined : true,
    };
  };
  if (!found) return [];
  const known = new Set(found.map(({ id }) => id));
  const gone = Object.keys(changed).filter((id) => !known.has(id));
  return [...found.map((line) => rowOf(line.id, line)), ...gone.map((id) => rowOf(id))];
}

/** Everybody who says something, in the order of the lines. */
export const speakersOf = (rows: readonly LineRow[]): readonly string[] => [
  ...new Set(rows.flatMap(({ speaker }) => speaker ?? [])),
];

/** The name that is lit: the speaker's, also when all lines of a tapped thing are theirs. */
export function narrowedName(rows: readonly LineRow[], narrowed: Narrowed | undefined): string | undefined {
  if (!narrowed || 'speaker' in narrowed) return narrowed?.speaker;
  const speakers = speakersOf(rows.filter(({ id }) => narrowed.ids.includes(id)));
  return speakers.length === 1 ? speakers[0] : narrowed.name;
}

/** The list: what is on screen first, then each speaker's lines, and at the end what the build no longer has. */
export function lineGroups(rows: readonly LineRow[], words: string, narrowed?: Narrowed): readonly LineGroup[] {
  const search = words.trim().toLowerCase();
  const isAsked = ({ id, speaker }: LineRow) =>
    !narrowed || ('speaker' in narrowed ? speaker === narrowed.speaker : narrowed.ids.includes(id));
  const found = rows.filter(
    (row) => isAsked(row) && [row.text, row.speaker ?? ''].some((text) => text.toLowerCase().includes(search)),
  );
  const shown = found.filter((row) => row.shown);
  const gone = found.filter((row) => row.gone);
  const rest = found.filter((row) => !row.gone && (narrowed || !row.shown));
  const bySpeaker = new Map<string | undefined, LineRow[]>();
  /* Somebody's own list begins with what they say now. */
  for (const row of narrowed ? [...rest].sort((a, b) => Number(!a.shown) - Number(!b.shown)) : rest)
    bySpeaker.set(row.speaker, [...(bySpeaker.get(row.speaker) ?? []), row]);
  const groups: LineGroup[] = [
    { title: 'On screen', rows: narrowed ? [] : shown },
    ...Array.from(bySpeaker, ([title, own]) => ({ title, rows: own })),
    { title: 'Not in the game now', rows: gone },
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/** What a person can put back with a button: the places the game fills in, of every version of the line. */
export const slotsOf = ({ text, own = '', before }: LineRow): readonly string[] =>
  tokensOf([own, before, text].join(' '));
