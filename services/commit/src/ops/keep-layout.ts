import { isDeepStrictEqual } from 'node:util';

type Node = { start: number; end: number; value: unknown; members?: Member[] };
type Member = { key: string; start: number; node: Node };

/** Where each value of a JSON text stands. The text was parsed before, so it is valid. */
function read(text: string): Node {
  let at = 0;
  const space = () => {
    while (/\s/u.test(text[at] ?? '')) at += 1;
  };
  const word = /"(?:[^"\\]|\\.)*"|[^\s,\]}]+/uy;
  const token = () => {
    word.lastIndex = at;
    const [found] = word.exec(text)!;
    at += found.length;
    return JSON.parse(found) as unknown;
  };
  const node = (): Node => {
    space();
    const start = at;
    const open = text[at];
    if (open !== '{' && open !== '[') return { value: token(), start, end: at };
    at += 1;
    const members: Member[] = [];
    for (space(); text[at] !== '}' && text[at] !== ']'; space()) {
      if (text[at] === ',') {
        at += 1;
        space();
      }
      const from = at;
      let key = String(members.length);
      if (open === '{') {
        key = token() as string;
        space();
        at += 1;
      }
      members.push({ key, start: from, node: node() });
    }
    at += 1;
    return { value: JSON.parse(text.slice(start, at)), members, start, end: at };
  };
  return node();
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The JSON text `before` with the values of `next`, written so that everything that did not change keeps its layout: one
 * saved setting used to lay out a whole design file again, over 600 lines (#4520).
 */
export function keepLayout(before: string, next: unknown): string {
  const pretty = before.trim().includes('\n');
  const written = (value: unknown, at: number): string => {
    if (!pretty) return JSON.stringify(value);
    const indent = /^\s*/u.exec(before.slice(before.lastIndexOf('\n', at - 1) + 1))![0];
    return JSON.stringify(value, null, 2).replaceAll('\n', `\n${indent}`);
  };
  const render = (node: Node, value: unknown): string => {
    const { start, end, members } = node;
    if (isDeepStrictEqual(node.value, value)) return before.slice(start, end);
    const first = members?.[0];
    const list = Array.isArray(node.value) && Array.isArray(value) && node.value.length === value.length;
    if (!first || !(list || (isRecord(node.value) && isRecord(value)))) return written(value, start);
    const values = value as Record<string, unknown>;
    const kept = members!.filter(({ key }) => Object.hasOwn(values, key));
    const added = Object.keys(values).filter((key) => !members!.some((member) => member.key === key));
    if (!kept.length) return written(value, start);
    const lead = before.slice(start + 1, first.start);
    const colon = list ? '' : before.slice(first.start, first.node.start).slice(JSON.stringify(first.key).length);
    const parts = [
      ...kept.map((member) => before.slice(member.start, member.node.start) + render(member.node, values[member.key])),
      ...added.map((key) => `${JSON.stringify(key)}${colon}${written(values[key], first.start)}`),
    ];
    // Between two members that stay, what stood there stays as well.
    const joined = parts.map((part, index) => {
      if (index === 0) return part;
      const place = index < kept.length ? members!.indexOf(kept[index]!) : 0;
      const neighbour = place > 0 ? members![place - 1]! : undefined;
      return `${neighbour ? before.slice(neighbour.node.end, members![place]!.start) : `,${lead}`}${part}`;
    });
    return before.slice(start, start + 1) + lead + joined.join('') + before.slice(members!.at(-1)!.node.end, end);
  };
  // Whatever the file looked like, its content decides.
  try {
    const root = read(before);
    const text = before.slice(0, root.start) + render(root, next) + before.slice(root.end);
    if (isDeepStrictEqual(JSON.parse(text), JSON.parse(JSON.stringify(next)))) return text;
  } catch {
    // Written anew below.
  }
  return `${JSON.stringify(next, null, 2)}\n`;
}
