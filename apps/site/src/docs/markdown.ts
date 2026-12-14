import { escapeHtml } from '../render/html.js';

/* The small Markdown subset the docs pages use: ## and ### headings, paragraphs, - and 1. lists, ``` fences, pipe
   tables, `code`, **bold** and [links](href). Anything else renders as plain text. */

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export type Heading = { level: 2 | 3; text: string; id: string };

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
}

export function renderMarkdown(source: string): { html: string; headings: Heading[] } {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const headings: Heading[] = [];
  const used = new Set<string>();
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    const fence = /^```(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').startsWith('```')) body.push(lines[index++] ?? '');
      index += 1;
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(##|###) (.+)$/.exec(line);
    if (heading) {
      const level = heading[1] === '##' ? 2 : 3;
      const text = heading[2] ?? '';
      let id = slugify(text);
      for (let n = 2; used.has(id); n += 1) id = `${slugify(text)}-${n}`;
      used.add(id);
      headings.push({ level, text: text.replace(/`/g, ''), id });
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      index += 1;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('|')) rows.push(cells(lines[index++] ?? ''));
      const [head = [], , ...body] = rows;
      out.push(
        `<div class="table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${body
          .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
      continue;
    }
    const list = /^(-|\d+\.) /.exec(line);
    if (list) {
      const ordered = list[1] !== '-';
      const items: string[] = [];
      while (index < lines.length && /^(-|\d+\.) /.test(lines[index] ?? '')) {
        let item = (lines[index++] ?? '').replace(/^(-|\d+\.) /, '');
        while (index < lines.length && /^ {2,}\S/.test(lines[index] ?? '')) item += ` ${(lines[index++] ?? '').trim()}`;
        items.push(`<li>${inline(item)}</li>`);
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      (lines[index] ?? '').trim() !== '' &&
      !/^(```|#{2,3} .+|\||(-|\d+\.) )/.test(lines[index] ?? '')
    )
      paragraph.push((lines[index++] ?? '').trim());
    out.push(`<p>${inline(paragraph.join(' '))}</p>`);
  }

  return { html: out.join('\n'), headings };
}
