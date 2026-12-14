/** Decode the contents of an ECMAScript module string literal without eval. */
export function decodeModuleSpecifier(raw: string): string | undefined {
  let output = '';
  const escapes: Readonly<Record<string, string>> = {
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
    v: '\v',
    '0': '\0',
  };
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i]!;
    if (char !== '\\') {
      output += char;
      continue;
    }
    const escaped = raw[++i];
    if (escaped === undefined) return undefined;
    if (escaped === '\n' || escaped === '\u2028' || escaped === '\u2029') continue;
    if (escaped === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      continue;
    }
    if (escaped === 'x' || escaped === 'u') {
      const braced = escaped === 'u' && raw[i + 1] === '{';
      const end = braced ? raw.indexOf('}', i + 2) : i + (escaped === 'x' ? 3 : 5);
      if (end < 0 || end > raw.length) return undefined;
      const digits = raw.slice(i + (braced ? 2 : 1), end);
      if (!/^[0-9a-f]+$/iu.test(digits) || (!braced && digits.length !== (escaped === 'x' ? 2 : 4))) return undefined;
      const code = Number.parseInt(digits, 16);
      if (code > 0x10ffff) return undefined;
      output += String.fromCodePoint(code);
      i = braced ? end : end - 1;
      continue;
    }
    if (/^[1-9]$/u.test(escaped) || (escaped === '0' && /[0-9]/u.test(raw[i + 1] ?? ''))) return undefined;
    output += escapes[escaped] ?? escaped;
  }
  return output;
}
