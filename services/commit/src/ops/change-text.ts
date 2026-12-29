const JOINER = '\u200b';

/**
 * Text from outside that goes on GitHub under the App's name. It cannot link or close a ticket, call a person, or pass
 * for one of the markers that this service reads back from a body.
 */
export function harmlessText(text: string): string {
  return text
    .replaceAll('<!--', '&lt;!--')
    .replace(/@(?=[A-Za-z0-9])/gu, `@${JOINER}`)
    .replace(/#(?=\d)/gu, `#${JOINER}`)
    .replace(/\bGH-(?=\d)/giu, (found) => found + JOINER)
    .replace(/\b(?:issues|pull|discussions)\/(?=\d)/giu, (found) => found + JOINER);
}

/** The server's own lines come first; the CI of the game's repository and `refsOf` read them there. */
export const pullBody = (ticket: number, description: string): string =>
  [
    `Refs #${ticket}`,
    '',
    'Roles: used none; added none; dropped none',
    '',
    'Handed in from outside the studio.',
    '',
    harmlessText(description),
  ].join('\n');

/** The ticket in a body that {@link pullBody} wrote. */
export function refsOf(body: string | null): number | undefined {
  const found = /^Refs #(\d+)/u.exec(body ?? '')?.[1];
  return found === undefined ? undefined : Number(found);
}
