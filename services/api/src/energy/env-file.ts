import { readFileSync } from 'node:fs';

// A provider key, read from its env file without sourcing it; never logged or sent to the client.
export function envFileValue(file: string, name: string): string | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^(?:export\s+)?([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match?.[1] === name) return match[2]!.replace(/^(["'])(.*)\1$/, '$2').trim() || null;
  }
  return null;
}
