/**
 * Parse a card index from bytes, one card at a time. The library index outgrew V8's string limit (~512 MB), so it
 * can no longer be decoded as one string for `JSON.parse`. Self-contained: the read worker runs its source text.
 */
export function scanIndexJson(buf: Buffer, onCard: (card: unknown) => void): Record<string, unknown> {
  const space = (at: number) => {
    while (buf[at] === 0x20 || buf[at] === 0x0a || buf[at] === 0x0d || buf[at] === 0x09) at++;
    return at;
  };
  // `at` is an opening quote; the result is just past its closing quote.
  const stringEnd = (at: number) => {
    let from = at + 1;
    for (;;) {
      const quote = buf.indexOf(0x22, from);
      if (quote < 0) throw new Error('unterminated string');
      let slashes = 0;
      while (buf[quote - 1 - slashes] === 0x5c) slashes++;
      if (slashes % 2 === 0) return quote + 1;
      from = quote + 1;
    }
  };
  const valueEnd = (start: number) => {
    const first = buf[start];
    if (first === 0x22) return stringEnd(start);
    let at = start;
    if (first === 0x7b || first === 0x5b) {
      let depth = 0;
      while (at < buf.length) {
        const byte = buf[at];
        if (byte === 0x22) {
          at = stringEnd(at);
          continue;
        }
        if (byte === 0x7b || byte === 0x5b) depth++;
        else if ((byte === 0x7d || byte === 0x5d) && --depth === 0) return at + 1;
        at++;
      }
      throw new Error('unterminated value');
    }
    while (at < buf.length && ![0x2c, 0x7d, 0x5d, 0x20, 0x0a, 0x0d, 0x09].includes(buf[at]!)) at++;
    if (at === start) throw new Error('expected a value');
    return at;
  };
  const text = (start: number, end: number): unknown => JSON.parse(buf.toString('utf8', start, end));
  const rest: Record<string, unknown> = {};
  let at = space(0);
  if (buf[at] !== 0x7b) throw new Error('card index is not a JSON object');
  at = space(at + 1);
  while (buf[at] !== 0x7d) {
    if (buf[at] !== 0x22) throw new Error('expected a key');
    const keyEnd = stringEnd(at);
    const key = text(at, keyEnd) as string;
    at = space(keyEnd);
    if (buf[at] !== 0x3a) throw new Error('expected ":"');
    at = space(at + 1);
    if (key === 'cards' && buf[at] === 0x5b) {
      rest.cards = true;
      at = space(at + 1);
      while (buf[at] !== 0x5d) {
        const end = valueEnd(at);
        onCard(text(at, end));
        at = space(end);
        if (buf[at] === 0x2c) at = space(at + 1);
        else if (buf[at] !== 0x5d) throw new Error('expected "," or "]"');
      }
      at += 1;
    } else {
      const end = valueEnd(at);
      rest[key] = text(at, end);
      at = end;
    }
    at = space(at);
    if (buf[at] === 0x2c) at = space(at + 1);
    else if (buf[at] !== 0x7d) throw new Error('expected "," or "}"');
  }
  if (space(at + 1) !== buf.length) throw new Error('trailing data after card index');
  return rest;
}
