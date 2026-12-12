import { expect, it } from 'vitest';

import { readJsonl } from '../src/jsonl.js';

it('preserves the committed bytes before an incomplete final record', () => {
  const committed = '{"seq":1, "profile":"Mia"}\n{"seq":2}\n';
  const text = `${committed}{"seq":3}`;
  const result = readJsonl(text);
  expect(result.records).toEqual([{ seq: 1, profile: 'Mia' }, { seq: 2 }]);
  expect(result.tornTail).toBe(true);
  expect(text.slice(0, result.committedLength)).toBe(committed);
  expect(readJsonl(`${text.slice(0, result.committedLength)}{"seq":3}\n`)).toEqual({
    records: [{ seq: 1, profile: 'Mia' }, { seq: 2 }, { seq: 3 }],
    tornTail: false,
    committedLength: text.length + 1,
  });
});

it('drops a malformed tail but rejects corruption between committed lines', () => {
  expect(readJsonl('1\n\u0000\n')).toEqual({ records: [1], tornTail: true, committedLength: 2 });
  expect(() => readJsonl('1\ninvalid\n3\n')).toThrow('Invalid committed JSONL record 2');
  expect(readJsonl('')).toEqual({ records: [], tornTail: false, committedLength: 0 });
});
