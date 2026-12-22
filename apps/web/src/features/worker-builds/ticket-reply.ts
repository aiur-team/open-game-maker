import type { GlassReplyQuote } from '../../components/glass/GlassReviewThread';

const MARK = 'Reply to ';
const blobImage = (image: string | undefined) =>
  image?.match(/(?:^|https?:\/\/[^/]+)(\/blobs\/sha256\/[a-f0-9]{64})(?:[?#].*)?$/u)?.[1];

/** A message's words without their Markdown marks: its quote is a line or two of plain words. */
export const plainWords = (text: string) =>
  text
    .replace(/!?\[([^[\]\n]*)\]\([^()\s]*\)/gu, '$1')
    .replace(/^ *(?:(?:#{1,6}|>|[-+*]) +)+/gmu, '')
    .replace(/\*\*|~~|`+/gu, '')
    .trim();

/** The current ticket endpoint accepts message text. A plain quote keeps the worker's reply context available
 * through that endpoint, while the marker lets the chat restore the source link after a reload. */
export function encodeReply(quote: GlassReplyQuote, text: string) {
  const excerpt = quote.text.replace(/\s+/gu, ' ').trim().slice(0, 300);
  const image = blobImage(quote.image);
  return `${MARK}[${encodeURIComponent(quote.key)}]${image ? `(${image})` : ''}\n> ${excerpt}\n\n${text}`;
}

export function decodeReply(text: string): { quote: GlassReplyQuote; text: string } | undefined {
  const match = /^Reply to \[([^\]\r\n]+)\](?:\((\/blobs\/sha256\/[a-f0-9]{64})\))?\n> ([^\n]+)\n\n([\s\S]*)$/u.exec(
    text,
  );
  if (!match) return;
  try {
    return { quote: { key: decodeURIComponent(match[1]!), image: match[2], text: match[3]! }, text: match[4]! };
  } catch {
    return;
  }
}
