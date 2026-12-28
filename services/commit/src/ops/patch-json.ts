import { isDeepStrictEqual } from 'node:util';

type Entry = { key: string; start: number; value: Node };
type Node = { start: number; end: number; entries?: Entry[]; items?: Node[] };
type Edit = { from: number; to: number; text: string };
type Json = Record<string, unknown>;

const WIDTH = 100;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where each value stands in a text that `JSON.parse` has accepted. */
function locate(source: string): Node {
  let at = 0;
  const skip = () => {
    while (/[\s,:]/u.test(source[at] ?? '')) at += 1;
  };
  const string = () => {
    const start = at;
    for (at += 1; source[at] !== '"'; at += 1) if (source[at] === '\\') at += 1;
    at += 1;
    return JSON.parse(source.slice(start, at)) as string;
  };
  const read = (): Node => {
    skip();
    const node: Node = { start: at, end: at };
    const opened = source[at];
    if (opened === '"') string();
    else if (opened === '{' || opened === '[') {
      const [entries, items]: [Entry[], Node[]] = [[], []];
      at += 1;
      for (skip(); source[at] !== '}' && source[at] !== ']'; skip()) {
        if (opened === '[') items.push(read());
        else {
          const start = at;
          entries.push({ key: string(), start, value: read() });
        }
      }
      at += 1;
      Object.assign(node, opened === '{' ? { entries } : { items });
    } else while (at < source.length && !/[\s,\]}]/u.test(source[at]!)) at += 1;
    node.end = at;
    return node;
  };
  return read();
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (!isObject(value)) return JSON.stringify(value);
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return entries.length
    ? `{ ${entries.map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`).join(', ')} }`
    : '{}';
}

/** On one line where that fits, or over several, as deep as the line it starts in. */
function render(value: unknown, indent: string, broken: boolean): string {
  const line = inline(value);
  if (!broken && indent.length + line.length <= WIDTH) return line;
  return JSON.stringify(value, null, 2).replaceAll('\n', `\n${indent}`);
}

/**
 * The same JSON text with a new value in it: only what differs is written again, so a commit of one setting changes one
 * line and the file keeps its formatting.
 */
export function patchJson(source: string, next: unknown): string {
  const edits: Edit[] = [];
  const indentAt = (at: number) => /^[ \t]*/u.exec(source.slice(source.lastIndexOf('\n', at - 1) + 1))![0];

  const objects = ({ start, entries }: Required<Pick<Node, 'start' | 'entries'>>, was: Json, now: Json) => {
    const first = entries.findIndex(({ key }) => key in now);
    entries.forEach(({ key, value }, index) => {
      if (key in now) visit(value, was[key], now[key]);
      else if (index > first) edits.push({ from: entries[index - 1]!.value.end, to: value.end, text: '' });
    });
    if (first > 0) edits.push({ from: entries[0]!.start, to: entries[first]!.start, text: '' });
    const added = Object.keys(now).filter((key) => !(key in was) && now[key] !== undefined);
    if (!added.length) return;
    const lines = source.slice(start, entries[0]!.start).includes('\n');
    const indent = indentAt(entries[0]!.start);
    const { end } = entries.at(-1)!.value;
    const text = added.map(
      (key) => `${lines ? `,\n${indent}` : ', '}${JSON.stringify(key)}: ${render(now[key], indent, false)}`,
    );
    edits.push({ from: end, to: end, text: text.join('') });
  };
  function visit(node: Node, was: unknown, now: unknown): void {
    if (isDeepStrictEqual(was, now)) return;
    const { start, end, entries, items } = node;
    if (entries && isObject(was) && isObject(now) && entries.some(({ key }) => key in now))
      return objects({ start, entries }, was, now);
    if (items && Array.isArray(was) && Array.isArray(now) && was.length === now.length)
      return items.forEach((item, index) => visit(item, was[index], now[index]));
    const broken = source.slice(start, end).includes('\n');
    edits.push({ from: start, to: end, text: render(now, indentAt(start), broken) });
  }

  visit(locate(source), JSON.parse(source), next);
  // From the end, so that what comes earlier stays where it was found.
  edits.sort((a, b) => b.from - a.from || b.to - a.to);
  const text = edits.reduce((before, { from, to, text }) => before.slice(0, from) + text + before.slice(to), source);
  // A file this can't edit exactly, such as one with a key twice, is written anew.
  const wanted: unknown = JSON.parse(JSON.stringify(next));
  try {
    if (isDeepStrictEqual(JSON.parse(text), wanted)) return text;
  } catch {
    /* Written anew below. */
  }
  return `${JSON.stringify(next, null, 2)}\n`;
}
