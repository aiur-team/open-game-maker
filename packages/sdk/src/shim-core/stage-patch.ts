/** Replace one exact staging anchor, rejecting upstream changes and ambiguous matches. */
export function replaceOnce(source: string, before: string, after: string, what: string): string {
  uniqueOffset(source, before, what);
  return source.replace(before, () => after);
}

/** Replace from the first boundary up to, but not including, the second boundary. */
export function replaceAnchors(source: string, start: string, end: string, after: string, what: string): string {
  const begin = uniqueOffset(source, start, what);
  const finish = uniqueOffset(source, end, what);
  if (finish < begin + start.length) throw new Error(`Unexpected ${what}`);
  return source.slice(0, begin) + after + source.slice(finish);
}

function uniqueOffset(source: string, anchor: string, what: string): number {
  const first = source.indexOf(anchor);
  if (!anchor || first < 0 || source.indexOf(anchor, first + 1) >= 0) throw new Error(`Unexpected ${what}`);
  return first;
}
