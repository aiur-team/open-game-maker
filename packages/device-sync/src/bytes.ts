const base64url = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const replacement = 0xfffd;

export function utf8Encode(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 3);
  let offset = 0;
  for (const character of text) {
    let code = character.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) code = replacement;
    if (code < 0x80) {
      bytes[offset++] = code;
    } else if (code < 0x800) {
      bytes[offset++] = 0xc0 | (code >> 6);
      bytes[offset++] = 0x80 | (code & 0x3f);
    } else if (code < 0x10000) {
      bytes[offset++] = 0xe0 | (code >> 12);
      bytes[offset++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (code & 0x3f);
    } else {
      bytes[offset++] = 0xf0 | (code >> 18);
      bytes[offset++] = 0x80 | ((code >> 12) & 0x3f);
      bytes[offset++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset++] = 0x80 | (code & 0x3f);
    }
  }
  return bytes.subarray(0, offset);
}

export function utf8Decode(bytes: Uint8Array): string {
  const characters: string[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const first = bytes[offset++]!;
    if (first < 0x80) {
      characters.push(String.fromCharCode(first));
      continue;
    }

    let continuation = 0;
    let code = replacement;
    if (first >= 0xc2 && first <= 0xdf) {
      continuation = 1;
      code = first & 0x1f;
    } else if (first >= 0xe0 && first <= 0xef) {
      continuation = 2;
      code = first & 0x0f;
    } else if (first >= 0xf0 && first <= 0xf4) {
      continuation = 3;
      code = first & 0x07;
    }

    for (let index = 0; index < continuation; index += 1) {
      const next = bytes[offset];
      const min = index === 0 && first === 0xe0 ? 0xa0 : index === 0 && first === 0xf0 ? 0x90 : 0x80;
      const max = index === 0 && first === 0xed ? 0x9f : index === 0 && first === 0xf4 ? 0x8f : 0xbf;
      if (next === undefined || next < min || next > max) {
        code = replacement;
        break;
      }
      offset += 1;
      code = (code << 6) | (next & 0x3f);
    }
    characters.push(String.fromCodePoint(code));
  }
  return characters.join('');
}

export function b64uEncode(bytes: Uint8Array): string {
  const characters: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const first = bytes[offset]!;
    const second = bytes[offset + 1];
    const third = bytes[offset + 2];
    characters.push(base64url[first >> 2]!, base64url[((first & 3) << 4) | ((second ?? 0) >> 4)]!);
    if (second !== undefined) characters.push(base64url[((second & 15) << 2) | ((third ?? 0) >> 6)]!);
    if (third !== undefined) characters.push(base64url[third & 63]!);
  }
  return characters.join('');
}

export function b64uDecode(text: string): Uint8Array {
  if (text.length % 4 === 1) throw new TypeError('Invalid base64url length');
  const bytes = new Uint8Array(Math.floor((text.length * 6) / 8));
  let offset = 0;
  let bits = 0;
  let pending = 0;
  for (const character of text) {
    const digit = base64url.indexOf(character);
    if (digit === -1) throw new TypeError('Invalid base64url character');
    bits = (bits << 6) | digit;
    pending += 6;
    if (pending >= 8) {
      pending -= 8;
      bytes[offset++] = bits >> pending;
      bits &= (1 << pending) - 1;
    }
  }
  if (bits !== 0) throw new TypeError('Noncanonical base64url tail');
  return bytes;
}
