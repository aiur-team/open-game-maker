function canonicalString(value: string): string {
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) throw new TypeError('JCS strings cannot contain lone surrogates');
  }
  return JSON.stringify(value);
}

function serialize(value: unknown, ancestors: Set<object>): string {
  if (typeof value === 'string') return canonicalString(value);
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('JCS numbers must be finite');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new TypeError('JCS accepts JSON values only');
  if (ancestors.has(value)) throw new TypeError('JCS cannot serialize a cycle');
  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (const item of value) items.push(serialize(item, ancestors));
      return `[${items.join(',')}]`;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) throw new TypeError('JCS expects plain JSON objects');
    const object = value as Record<string, unknown>;
    const fields: string[] = [];
    for (const key of Object.keys(object).sort()) {
      const item = object[key];
      if (item !== undefined) fields.push(`${canonicalString(key)}:${serialize(item, ancestors)}`);
    }
    return `{${fields.join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

/** RFC 8785 canonical JSON, with optional object properties omitted before signing. */
export function canonicalize(value: unknown): string {
  return serialize(value, new Set());
}
