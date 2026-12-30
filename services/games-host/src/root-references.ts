import { posix } from 'node:path';

const ENDINGS: Record<string, string | undefined> = { '<!--': '-->', '/*': '*/', 'url(': ')' };

interface Block {
  index: number;
  tag: string;
  kind: string;
  content: string;
  end: string;
}

/** The `<style>` and `<script>` elements of a page. An end that is missing once is not looked for again (#4698). */
function rawBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const start = /<(style|script)\b/giu;
  const ends = { style: /<\/style\s*>/giu, script: /<\/script\s*>/giu };
  const missing = new Set<string>();
  let close = -1;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    if (close < start.lastIndex) close = text.indexOf('>', start.lastIndex);
    if (close < 0) break;
    const kind = /^style$/iu.test(match[1]!) ? 'style' : 'script';
    if (missing.has(kind)) continue;
    ends[kind].lastIndex = close + 1;
    const end = ends[kind].exec(text);
    if (!end) {
      missing.add(kind);
      continue;
    }
    const tag = text.slice(match.index, close + 1);
    blocks.push({ index: match.index, tag, kind, content: text.slice(close + 1, end.index), end: end[0] });
    start.lastIndex = end.index + end[0].length;
  }
  return blocks;
}

/**
 * Rewrite root-relative URL values without altering absolute URLs containing the same path. It runs on files of other
 * people in the API's own process, so its time has to grow with the text only: whatever lacks its end once is not looked
 * for again.
 */
export function rewriteRootReferences(
  text: string,
  rewrite: (value: string, moduleRelative: boolean) => string,
  css = false,
  html = false,
): string {
  if (html) {
    const blocks = rawBlocks(text);
    if (blocks.length) {
      let cursor = 0;
      let result = '';
      for (const block of blocks) {
        result += rewriteRootReferences(text.slice(cursor, block.index), rewrite, false, true);
        result +=
          rewriteRootReferences(block.tag, rewrite, false, true) +
          rewriteRootReferences(block.content, rewrite, block.kind === 'style') +
          block.end;
        cursor = block.index + block.tag.length + block.content.length + block.end.length;
      }
      return result + rewriteRootReferences(text.slice(cursor), rewrite, false, true);
    }
  }
  const pattern = html
    ? /<!--|["'`]|url\(|(\b(?:src|href|poster)\s*=\s*)(\/(?!\/)[^\s>]+)/gsu
    : /\/\/[^\r\n]*|\/\*|["'`]|url\(|(\b(?:src|href|poster)\s*=\s*)(\/(?!\/)[^\s>]+)/gsu;
  const missing = new Set<string>();
  let result = '';
  let cursor = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const offset = match.index;
    let whole = match[0];
    const [, attribute, attributeValue] = match;
    let cssValue: string | undefined;
    let quote: string | undefined;
    let value: string | undefined;
    const ending = ENDINGS[whole.toLowerCase()];
    if (missing.has(whole)) {
      /* Nothing closes it: plain text. */
    } else if (ending) {
      const end = text.indexOf(ending, pattern.lastIndex);
      if (end < 0) missing.add(whole);
      else {
        if (ending === ')') cssValue = text.slice(pattern.lastIndex, end);
        whole = text.slice(offset, end + ending.length);
        pattern.lastIndex = end + ending.length;
      }
    } else if (whole === '"' || whole === "'" || whole === '`') {
      quote = whole;
      let end = offset + 1;
      while (end < text.length && text[end] !== quote) {
        end += text[end] === '\\' && end + 1 < text.length ? 2 : 1;
      }
      if (end < text.length) {
        whole = text.slice(offset, end + 1);
        value = text.slice(offset + 1, end);
        pattern.lastIndex = end + 1;
      } else missing.add(whole);
    }
    const replacement = (() => {
      if (attribute && attributeValue) return html ? attribute + rewrite(attributeValue, false) : whole;
      if (quote !== undefined && value !== undefined) {
        const before = text.slice(Math.max(0, offset - 120), offset);
        const after = text.slice(offset + whole.length, offset + whole.length + 60);
        if (html && /\bstyle\s*=\s*$/iu.test(before))
          return `${quote}${rewriteRootReferences(value, rewrite, true)}${quote}`;
        const moduleRelative =
          /\b(?:from|import)\s*(?:\(\s*)?$/u.test(before) ||
          (/\bnew\s+URL\s*\(\s*$/u.test(before) && /^\s*,\s*import\.meta\.url/u.test(after));
        return `${quote}${rewrite(value, moduleRelative)}${quote}`;
      }
      if (cssValue === undefined || !css) return whole;
      const trimmed = cssValue.trim();
      const quoteChar = trimmed[0];
      const quoted = (quoteChar === '"' || quoteChar === "'") && trimmed.endsWith(quoteChar);
      const path = quoted ? trimmed.slice(1, -1) : trimmed;
      return whole.replace(path, rewrite(path, true));
    })();
    result += text.slice(cursor, offset) + replacement;
    cursor = offset + whole.length;
  }
  return result + text.slice(cursor);
}

/** Make a build's own absolute addresses relative, so a frame asks for them through its own channel. */
export function scopeLegacyAssets(
  text: string,
  gameId: string,
  buildId: string,
  file: string,
  source?: { gameId: string; buildId: string },
  css = false,
): string {
  const old = `/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  const sourcePath = source ? `/g/${encodeURIComponent(source.gameId)}/${encodeURIComponent(source.buildId)}/` : old;
  const relativeFile = (target: string) => {
    const path = posix.relative(posix.dirname(file), target);
    return path.startsWith('.') ? path : `./${path}`;
  };
  return rewriteRootReferences(
    text,
    (value, moduleRelative) => {
      if (value.startsWith(old) || value.startsWith(sourcePath)) {
        const target = value.slice(value.startsWith(old) ? old.length : sourcePath.length);
        return css || moduleRelative ? relativeFile(target) : `./${target}`;
      }
      return value.replace(/^\/a\/([0-9a-f]{64}\.[a-z0-9]{1,12})(?=$|[?#])/u, (_match, name: string) =>
        css || moduleRelative ? relativeFile(`a/${name}`) : `./a/${name}`,
      );
    },
    css,
    /\.(?:html|svg)$/u.test(file),
  );
}
