import { Fragment, memo, useState, type ReactNode } from 'react';

import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';
import './glass-message-text.css';

/**
 * A chat message's Markdown as React elements (#3518). The words come from agents and tickets, so they are untrusted:
 * nothing is ever parsed as HTML, a link opens only a web or mail address, and a picture loads only from OGM or GitHub.
 * Text without Markdown stays one paragraph with its own line breaks.
 */

const MAX_DEPTH = 6;
const ITEM = /^( *)([-+*]|\d{1,9}[.)])(?: +(.*))?$/;
const HEADING = /^ {0,3}(#{1,6}) +(.*)$/;
const RULE = /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/;
const FENCE = /^ *(`{3,}|~{3,})[^`]*$/;
const QUOTE = /^ {0,3}> ?/;

/* Spans are length-limited so hostile text cannot make a search slow. In order: escape, code, picture or link,
   bold, strike, italic, bare address. */
const SPAN = '(\\S|\\S[\\s\\S]{0,2000}?\\S)';
const INLINE = new RegExp(
  [
    '\\\\([!-/:-@[-`{-~])',
    '(`{1,3})(?!`)([^`]|[^`][\\s\\S]{0,2000}?[^`])\\2(?!`)',
    '(!?)\\[([^[\\]\\n]{0,500})\\]\\(<?([^\\s()<>]{1,2000}(?:\\([^\\s()<>]{0,200}\\)[^\\s()<>]{0,2000})?)>?(?: +"[^"\\n]{0,500}")?\\)',
    `(\\*\\*|__)(?![\\s/])${SPAN}\\7(?![\\w*/])`,
    `~~(?!\\s)${SPAN}~~`,
    `([*_])(?![\\s*_./])${SPAN}\\10(?![\\w*/])`,
    '<?(https?:\\/\\/[^\\s<>"`|*]{1,2000})>?',
  ].join('|'),
  'g',
);

function safeHref(address: string): string | undefined {
  try {
    const url = new URL(address);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

// Any other host would learn who opened the chat, and a planted address could carry words out of it.
function pictureUrl(address: string): string | undefined {
  const blob = /^\/blobs\/sha256\/([0-9a-f]{64})$/.exec(address)?.[1];
  if (blob) return blobUrl(`sha256:${blob}`);
  const href = safeHref(address);
  if (!href) return undefined;
  const { protocol, host, pathname } = new URL(href);
  const github =
    host.endsWith('.githubusercontent.com') || (host === 'github.com' && pathname.startsWith('/user-attachments/'));
  return protocol === 'https:' && github ? href : undefined;
}

function SafeLink({ address, children }: { address: string; children: ReactNode }) {
  const href = safeHref(address);
  return href ? (
    <a href={href} title={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    children
  );
}

function Picture({ address, name }: { address: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const url = pictureUrl(address);
  if (!url || failed) return <SafeLink address={address}>{name || 'Picture'}</SafeLink>;
  return (
    <img
      {...apiMediaProps(url)}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function bareLink(raw: string): { address: string; rest: string } {
  const end = /[.,;:!?'\]}_~)]+$/.exec(raw);
  let address = end ? raw.slice(0, end.index) : raw;
  // A closing bracket belongs to the address when the address opened it.
  if (end?.[0].startsWith(')') && address.includes('(')) address += ')';
  return { address, rest: raw.slice(address.length) };
}

function inlineMatch(match: RegExpExecArray, depth: number): ReactNode {
  const [all, escaped, , code, picture, label, address, , bold, strike, , italic, bare] = match;
  if (escaped) return escaped;
  if (code) return <code>{code.replace(/^ (.*\S.*) $/, '$1')}</code>;
  if (address)
    return picture ? (
      <Picture address={address} name={label!} />
    ) : (
      <SafeLink address={address}>{label ? inline(label, depth + 1) : address}</SafeLink>
    );
  if (bold) return <strong>{inline(bold, depth + 1)}</strong>;
  if (strike) return <del>{inline(strike, depth + 1)}</del>;
  if (italic) return <em>{inline(italic, depth + 1)}</em>;
  if (!bare) return all;
  const { address: link, rest } = bareLink(bare);
  return (
    <>
      <SafeLink address={link}>{link}</SafeLink>
      {all.startsWith('<') && all.endsWith('>') ? '' : rest}
    </>
  );
}

function inline(text: string, depth = 0): ReactNode {
  if (depth > MAX_DEPTH) return text;
  const out: ReactNode[] = [];
  const pattern = new RegExp(INLINE);
  let from = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    // `load_game_state` and `src/**/a.ts` are words, not emphasis.
    const inWord = (match[7] || match[10]) && /[\w/*]/.test(text[match.index - 1] ?? '');
    if (inWord) {
      pattern.lastIndex = match.index + (match[7] ?? match[10])!.length;
      continue;
    }
    if (match.index > from) out.push(text.slice(from, match.index));
    out.push(<Fragment key={match.index}>{inlineMatch(match, depth)}</Fragment>);
    from = match.index + match[0].length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .replaceAll('\\|', '\u0000')
    .split('|')
    .map((cell) => cell.trim().replaceAll('\u0000', '|'));

// The last row of a message still being written counts as a table as soon as it starts like one.
function startsTable(lines: string[], at: number): boolean {
  const line = lines[at]!;
  if (!line.includes('|')) return false;
  if (at + 1 === lines.length) return /^ {0,3}\|.*\S/.test(line);
  const next = lines[at + 1]!;
  const divider = at + 2 === lines.length ? /^:?-*:?$/ : /^:?-+:?$/;
  return next.includes('|') && cells(next).every((cell) => divider.test(cell));
}

const startsBlock = (lines: string[], at: number) => {
  const line = lines[at]!;
  const item = ITEM.exec(line);
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    // A wrapped line that happens to begin with a number, or a lone dash, is still part of its sentence.
    Boolean(item?.[3] && (/^[-+*]$/.test(item[2]!) || /^1[.)]$/.test(item[2]!))) ||
    startsTable(lines, at)
  );
};

type Block = { node: ReactNode; next: number };

function codeBlock(lines: string[], at: number): Block {
  const mark = FENCE.exec(lines[at]!)![1]!;
  let end = at + 1;
  while (end < lines.length && !(lines[end]!.trim().startsWith(mark) && FENCE.test(lines[end]!))) end += 1;
  return {
    node: (
      <pre tabIndex={0}>
        <code>{lines.slice(at + 1, end).join('\n')}</code>
      </pre>
    ),
    next: end + 1,
  };
}

function tableBlock(lines: string[], at: number): Block {
  const head = cells(lines[at]!);
  let end = at + 2;
  while (end < lines.length && lines[end]!.includes('|')) end += 1;
  const rows = lines.slice(at + 2, end).map(cells);
  return {
    node: (
      <div className="ogm-message-table" role="region" aria-label="Table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {head.map((cell, index) => (
                <th key={index}>{inline(cell)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {head.map((_cell, column) => (
                  <td key={column}>{inline(row[column] ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    next: end,
  };
}

const indentOf = (line: string) => line.length - line.trimStart().length;

function listBlock(lines: string[], at: number, depth: number): Block {
  const [, lead, marker] = ITEM.exec(lines[at]!)!;
  const ordered = /\d/.test(marker!);
  const base = lead!.length;
  const items: string[][] = [];
  let width = 0;
  let next = at;
  for (; next < lines.length; next += 1) {
    const line = lines[next]!;
    const item = RULE.test(line) ? null : ITEM.exec(line);
    if (item && item[1]!.length <= base + 1) {
      if (/\d/.test(item[2]!) !== ordered) break;
      width = item[1]!.length + item[2]!.length + 1;
      items.push([(item[3] ?? '').replace(/^\[([ xX])\] /, (_all, done: string) => (done === ' ' ? '☐ ' : '☑ '))]);
      continue;
    }
    if (!line.trim()) {
      // A gap stays inside the list only when the list goes on after it.
      const after = lines.slice(next).find((later) => later.trim());
      const more = after && ITEM.exec(after);
      if (!after || !(indentOf(after) >= base + 2 || (more && /\d/.test(more[2]!) === ordered))) break;
      items.at(-1)!.push('');
      continue;
    }
    const inside = indentOf(line) >= base + 2;
    if (!inside && (!lines[next - 1]!.trim() || startsBlock(lines, next))) break;
    items.at(-1)!.push(line.slice(Math.min(indentOf(line), width)));
  }
  const List = ordered ? 'ol' : 'ul';
  return {
    node: (
      <List start={ordered ? Number.parseInt(marker!, 10) : undefined}>
        {items.map((item, index) => (
          <li key={index}>{blocks(item, depth + 1)}</li>
        ))}
      </List>
    ),
    next,
  };
}

function quoteBlock(lines: string[], at: number, depth: number): Block {
  let next = at;
  while (next < lines.length && QUOTE.test(lines[next]!)) next += 1;
  const inner = lines.slice(at, next).map((line) => line.replace(QUOTE, ''));
  return { node: <blockquote>{blocks(inner, depth + 1)}</blockquote>, next };
}

function readBlock(lines: string[], at: number, depth: number): Block {
  const line = lines[at]!;
  if (FENCE.test(line)) return codeBlock(lines, at);
  const heading = HEADING.exec(line);
  if (heading) {
    const Heading = `h${Math.min(6, heading[1]!.length + 2)}` as 'h3';
    return { node: <Heading>{inline(heading[2]!.replace(/ +#+ *$/, ''))}</Heading>, next: at + 1 };
  }
  if (RULE.test(line)) return { node: <hr />, next: at + 1 };
  if (startsTable(lines, at)) return tableBlock(lines, at);
  if (depth < MAX_DEPTH && QUOTE.test(line)) return quoteBlock(lines, at, depth);
  if (depth < MAX_DEPTH && ITEM.exec(line)?.[3]) return listBlock(lines, at, depth);
  let next = at + 1;
  while (next < lines.length && lines[next]!.trim() && !startsBlock(lines, next)) next += 1;
  return { node: <p>{inline(lines.slice(at, next).join('\n'))}</p>, next };
}

function blocks(lines: string[], depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  for (let at = 0; at < lines.length; ) {
    if (!lines[at]!.trim()) {
      at += 1;
      continue;
    }
    const { node, next } = readBlock(lines, at, depth);
    out.push(<Fragment key={at}>{node}</Fragment>);
    at = next;
  }
  return out;
}

/** Closes the mark a message still being written has open on its last line, so its words do not jump when it closes. */
function settle(lines: string[]): string[] {
  let last = lines.at(-1)!;
  if (FENCE.test(last) || lines.filter((line) => FENCE.test(line)).length % 2) return lines;
  const open = /(?:^|[\s(>|*])`([^`]*)$/.exec(last.replace(/`[^`]*`/g, ''));
  if (open) last = open[1]!.trim() ? `${last.trimEnd()}\`` : last.replace(/`\s*$/, '');
  else {
    last = last.replace(/!?\[([^[\]]{1,500})\]\([^\s)]{0,2000}$/, '$1');
    const words = last.replace(/`[^`]*`/g, '');
    if (words.split('**').length % 2 === 0) {
      if (/(?:^|\s)\*\*$/.test(words)) last = last.slice(0, -2);
      else if (/(?:^|[\s(>|])\*\*(?![\s/*])[^*]*\*?$/.test(words)) last = `${last.replace(/\s*\*?$/, '')}**`;
    }
  }
  return [...lines.slice(0, -1), last];
}

export const GlassMessageText = memo(function GlassMessageText({ text }: { text: string }) {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\t+/, (tabs) => '    '.repeat(tabs.length)));
  return <div className="ogm-message-text">{blocks(settle(lines))}</div>;
});
