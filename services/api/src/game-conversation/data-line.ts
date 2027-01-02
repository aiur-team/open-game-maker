/** A game's own words as one line of a prompt: none of them can close the markers, or start a line. */
export const dataLine = (data: object): string =>
  JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
