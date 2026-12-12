export type JsonlRead = { records: unknown[]; tornTail: boolean; committedLength: number };

/** A final record is committed only once its newline is present. */
export function readJsonl(text: string): JsonlRead {
  const records: unknown[] = [];
  let committedLength = 0;
  while (committedLength < text.length) {
    const end = text.indexOf('\n', committedLength);
    if (end === -1) break;
    try {
      records.push(JSON.parse(text.slice(committedLength, end)) as unknown);
    } catch {
      if (end === text.length - 1) break;
      throw new SyntaxError(`Invalid committed JSONL record ${records.length + 1}`);
    }
    committedLength = end + 1;
  }
  return { records, tornTail: committedLength < text.length, committedLength };
}
