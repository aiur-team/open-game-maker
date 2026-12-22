/** `bytes=a-b`, `bytes=a-` or `bytes=-n`, clamped to the file; `undefined` for a malformed or unsatisfiable range. */
export function byteRange(value: string, bytes: number): { start: number; end: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || bytes === 0) return undefined;
  if (!match[1]) {
    const length = Number(match[2]);
    if (!Number.isSafeInteger(length) || length <= 0) return undefined;
    return { start: Math.max(0, bytes - length), end: bytes - 1 };
  }
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : bytes - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start >= bytes || requestedEnd < start)
    return undefined;
  return { start, end: Math.min(requestedEnd, bytes - 1) };
}
