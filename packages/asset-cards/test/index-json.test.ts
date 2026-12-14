import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readIndexJson, writeIndexJson } from '../src/index-json.js';
import { scanIndexJson } from '../src/index-scan.js';
import type { CardIndex } from '../src/types.js';

it('parses a multi-batch index off the event loop and preserves the data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'index-json-'));
  try {
    const path = join(root, 'index.json');
    const index = { version: 4, cards: Array.from({ length: 300 }, (_, n) => ({ id: `card-${n}` })), inputs: ['a'] };
    await writeIndexJson(path, index as unknown as CardIndex);
    let done = false;
    const originalArgs = process.execArgv;
    process.execArgv = [...originalArgs, '--input-type=module'];
    try {
      const reading = readIndexJson(path).then((value) => {
        done = true;
        return value;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(done).toBe(false);
      expect(await reading).toEqual(index);
    } finally {
      process.execArgv = originalArgs;
    }
    await writeFile(path, '{');
    await expect(readIndexJson(path)).rejects.toThrow('Could not parse card index');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('parses an index card by card, as JSON.parse would, whatever the key order or escaping', () => {
  const tricky = {
    id: 'quote"\\',
    title: 'brackets ] } [ { and , commas',
    escaped: 'slash \\" still inside',
    nested: { list: [1, -2.5e3, true, false, null, { deep: ['"]'] }] },
    unicode: 'café ☕  ',
  };
  const document = {
    cards: [tricky, { id: 'plain' }],
    version: 4,
    errors: [],
    inputs: ['packs/a/cards/x.card.json'],
  };
  for (const text of [
    JSON.stringify(document),
    JSON.stringify(document, null, 2),
    `\n ${JSON.stringify(document)}\n`,
  ]) {
    const cards: unknown[] = [];
    const rest = scanIndexJson(Buffer.from(text), (card) => cards.push(card));
    expect({ ...rest, cards }).toEqual(document);
  }
  for (const broken of ['{', '{"cards":[{"id":"a"}', '{"cards":[] } x', '[1]', '{"a" 1}'])
    expect(() => scanIndexJson(Buffer.from(broken), () => undefined), broken).toThrow();
});

it('reads only the requested cards while keeping every other field', async () => {
  const root = await mkdtemp(join(tmpdir(), 'index-json-ids-'));
  try {
    const path = join(root, 'index.json');
    const cards = Array.from({ length: 300 }, (_, n) => ({ id: `card-${n}` }));
    await writeIndexJson(path, { version: 4, cards, inputs: ['a'] } as unknown as CardIndex);
    expect(await readIndexJson(path, ['card-7', 'card-299', 'absent'])).toEqual({
      version: 4,
      cards: [{ id: 'card-7' }, { id: 'card-299' }],
      inputs: ['a'],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
