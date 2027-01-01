import type { EditorLine } from '@ogm/contracts/game';

/** A text of the game: its own words, under an id that stays the same when they change. */
export type Line = Pick<EditorLine, 'id' | 'text' | 'speaker' | 'voiced'>;
export type Lines = ReturnType<typeof createLines>;

/**
 * Every text a player reads, with the changes a person made to it in the editor. Ask it for each text at the moment it is
 * drawn. Give `change` the value of the `lines` control from the design, at the start and in `applyDesign`, and answer
 * the editor's `lines` with `list`.
 */
export function createLines(own: readonly Line[]) {
  const byId = new Map(own.map((line) => [line.id, line]));
  if (byId.size < own.length) throw new Error('two lines have one id');
  let changed = new Map<string, string>();
  const said = (id: string) => changed.get(id) ?? byId.get(id)?.text ?? '';
  return {
    /** The value of the `lines` control: every changed line, or nothing. */
    change(value: unknown): void {
      const entries = typeof value === 'object' && value !== null ? Object.entries(value) : [];
      /* The editor keeps who says a line beside its text. */
      const texts = entries.map(([id, line]) => [id, (line as { text?: unknown } | null)?.text ?? line]);
      changed = new Map(texts.filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    },
    /** What is said now, with `{name}` filled in from `values`. It is text, never HTML. Empty for an id nobody knows. */
    say(id: string, values: Readonly<Record<string, string | number>> = {}): string {
      return said(id).replace(/\{([^{}\s]+)\}/g, (token, name: string) =>
        Object.hasOwn(values, name) ? String(values[name]) : token,
      );
    },
    /** Its recording says other words, so don't play it. */
    isChanged: (id: string): boolean => said(id) !== (byId.get(id)?.text ?? ''),
    /** The answer to the editor's `lines`. `shown` are the ids on screen now. */
    list(ids?: readonly string[], shown: readonly string[] = []): EditorLine[] {
      const asked = ids && new Set(ids);
      const answer = own
        .filter(({ id }) => !asked || asked.has(id))
        .map((line): EditorLine => {
          const text = said(line.id);
          return {
            ...line,
            text,
            ...(text === line.text ? {} : { own: line.text }),
            ...(shown.includes(line.id) ? { shown: true } : {}),
          };
        });
      return [...answer.filter((line) => line.shown), ...answer.filter((line) => !line.shown)];
    },
  };
}
