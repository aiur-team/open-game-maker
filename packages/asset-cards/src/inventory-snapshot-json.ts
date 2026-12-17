type Container = { kind: 'array' } | { kind: 'object'; expectingKey: boolean; keys: Set<string> };

function stringEnd(text: string, start: number): number {
  let end = text.indexOf('"', start + 1);
  while (end >= 0) {
    let slash = end - 1;
    while (slash > start && text[slash] === '\\') slash--;
    if ((end - slash - 1) % 2 === 0) return end + 1;
    end = text.indexOf('"', end + 1);
  }
  throw new Error('invalid inventory JSON');
}

/** JSON.parse has validated the syntax; this pass rejects duplicate keys before any data is trusted. */
export function assertUniqueJsonKeys(text: string): void {
  const stack: Container[] = [];
  for (let at = 0; at < text.length; at++) {
    const character = text[at];
    const parent = stack.at(-1);
    if (character === '"') {
      const end = stringEnd(text, at);
      if (parent?.kind === 'object' && parent.expectingKey) {
        const key = JSON.parse(text.slice(at, end)) as string;
        if (parent.keys.has(key)) throw new Error('duplicate inventory JSON key');
        parent.keys.add(key);
        parent.expectingKey = false;
      }
      at = end - 1;
    } else if (character === '{') stack.push({ kind: 'object', expectingKey: true, keys: new Set() });
    else if (character === '[') stack.push({ kind: 'array' });
    else if (character === '}' || character === ']') stack.pop();
    else if (character === ',' && parent?.kind === 'object') parent.expectingKey = true;
  }
}
