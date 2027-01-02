export const KINDS = ['role', 'skill', 'concept', 'mechanic', 'resource', 'page'] as const;
export type Kind = (typeof KINDS)[number];

/** One line of `gm skills search`. */
export type Hit = { kind: Kind; name: string; description: string };
/** `words`: how many of the asked words it has. */
export type Scored = Hit & { words: number; score: number };
type Field = [text: string, weight: number];

/* Words of a question that say nothing about what is asked; every game text has "player" and "game". */
const COMMON = new Set(
  (
    'a about after all also an and any are as at be been but by can could did do does else for from get gets give had ' +
    'has have how i if in into is it its just keep keeps let like make makes me more my need no not of on one or our ' +
    'out player players game games should so some something than that the their them then there these they thing ' +
    'things this to too up us want was we what when where which who why will with would you your'
  ).split(' '),
);

/** `enemies` and `enemy`, `bosses` and `boss`, `hits` and `hit` are one word. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(?:ss|sh|ch|x)es$/u.test(word)) return word.slice(0, -2);
  return word.length > 3 && /[^su]s$/u.test(word) ? word.slice(0, -1) : word;
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const labelsOf = (text: string) => text.toLowerCase().match(/[a-z]+:[a-z0-9-]+/gu) ?? [];

function tokens(text: string): string[] {
  return [...wordsOf(text).map(stem), ...labelsOf(text)];
}

/** What a question asks for: its words without the common ones, and a label such as `role:combat` as one word. */
function terms(words: string[]): string[] {
  const text = words.join(' ');
  const labels = labelsOf(text);
  const all = wordsOf(labels.reduce((rest, label) => rest.replace(label, ' '), text.toLowerCase()));
  const telling = all.filter((word) => word.length > 1 && !COMMON.has(word));
  return [...new Set([...labels, ...(telling.length + labels.length > 0 ? telling : all).map(stem)])];
}

/* A longer word also finds what starts with it: `time` finds `timed`, `map` does not find `mapping`. */
const isHit = (term: string, token: string) => token === term || (term.length > 3 && token.startsWith(term));

/** Whether the text has any of the asked words. */
export function hasAny(text: string, words: string[]): boolean {
  const read = tokens(text);
  return terms(words).some((term) => read.some((token) => isHit(term, token)));
}

/* `reflect` and `reflection` are forms of one word; `type` and `typeface` are two. */
const isForm = (term: string, token: string) => isHit(term, token) && token.length - term.length <= 3;

/* This many other words may stand between two of a phrase. */
const GAP = 2;

/**
 * How many telling words a phrase has, when the text says them in this order and close together: `fill in the rest` in
 * "you fill in the rest". Otherwise 0.
 */
export function phraseIn(text: string, phrase: string): number {
  const read = tokens(text);
  const wanted = terms([phrase]);
  const says = (term: string, token: string) => isForm(term, token) || isForm(token, term);
  const from = (start: number) => {
    let at = start;
    return wanted.slice(1).every((term) => {
      const next = read.findIndex((token, place) => place > at && place <= at + 1 + GAP && says(term, token));
      at = next;
      return next > 0;
    });
  };
  return read.some((token, start) => says(wanted[0]!, token) && from(start)) ? wanted.length : 0;
}

/**
 * The entries that have any of the words, those with the most of them first. `aside` is text about the entry's subject,
 * not the entry: it finds the entry, but does not count as having the word.
 */
export function matching<T, H extends Hit>(
  entries: T[],
  words: string[],
  describe: (entry: T) => { hit: H; fields: Field[]; aside?: string },
): (H & Scored)[] {
  const asked = terms(words);
  return entries
    .map((entry) => {
      const { hit, fields, aside = '' } = describe(entry);
      const near = tokens(aside);
      const read = fields.map(([text, weight]) => ({ tokens: tokens(text), weight }));
      const scores = asked.map((term) =>
        read.reduce((sum, field) => sum + (field.tokens.some((token) => isHit(term, token)) ? field.weight : 0), 0),
      );
      return {
        ...hit,
        words: scores.filter((score) => score > 0).length,
        score:
          scores.reduce((sum, score) => sum + score, 0) +
          asked.filter((term) => near.some((token) => isHit(term, token))).length,
      };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.words - a.words || b.score - a.score || a.name.localeCompare(b.name));
}

/**
 * Roles, skills, concepts, mechanics, resources, then pages. What has fewer of the words than the best hit comes after everything that
 * has as many, in the same order, so one shared word ("time") does not hide what the question means.
 */
export function inOrder<H extends Hit>(hits: (H & Scored)[]): (H & Scored)[] {
  const best = Math.max(0, ...hits.map(({ words }) => words));
  const place = ({ kind, words }: Scored) => (words === best ? 0 : KINDS.length) + KINDS.indexOf(kind);
  return [...hits].sort((a, b) => place(a) - place(b) || b.words - a.words);
}
