import { posix } from 'node:path';

const hex =
  /#[a-f\d]{8}(?![\w-])|#[a-f\d]{6}(?![\w-])|#[a-f\d]{4}(?![\w-])|#[a-f\d]{3}(?![\w-])|\b0x[a-f\d]{6}(?:[a-f\d]{2})?(?![\w-])/i;
const hashHex = /#[a-f\d]{8}(?![\w-])|#[a-f\d]{6}(?![\w-])|#[a-f\d]{4}(?![\w-])|#[a-f\d]{3}(?![\w-])/i;
const numericHex = /\b0x[a-f\d]{6}(?:[a-f\d]{2})?(?![\w-])/i;

function withoutCssUrls(text: string): string {
  return text.replace(/"[^"]*"|'[^']*'|\burl\((?:[^)"']|"[^"]*"|'[^']*')*\)/gi, (token) =>
    token.startsWith('"') || token.startsWith("'") ? token : token.replace(/[^\n]/g, ' '),
  );
}

/** Preserve line numbers and quoted text while removing comments from source evidence. */
function withoutComments(text: string, stripLineComments: boolean): string {
  let result = '';
  let quote = '';
  let comment = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const pair = text.slice(i, i + 2);
    if (comment) {
      if ((comment === 'line' && char === '\n') || (comment === 'block' && pair === '*/')) {
        if (comment === 'block') {
          result += '  ';
          i++;
        } else result += '\n';
        comment = '';
      } else result += char === '\n' ? '\n' : ' ';
      continue;
    }
    if (quote) {
      result += char;
      if (char === '\\' && i + 1 < text.length) result += text[++i];
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      result += char;
      continue;
    }
    if (pair === '/*') {
      comment = 'block';
      result += '  ';
      i++;
      continue;
    }
    if (pair === '//' && stripLineComments) {
      comment = 'line';
      result += '  ';
      i++;
      continue;
    }
    result += char;
  }
  return result.replace(/<!--[\s\S]*?-->/g, (commentText) => commentText.replace(/[^\n]/g, ' '));
}

/** Map a zero-context Git diff to line numbers in the new file. */
function addedLineNumbers(diff: string): Set<number> {
  const result = new Set<number>();
  const removed = new Map<string, number>();
  let inHunk = false;
  for (const row of diff.split('\n')) {
    if (row.startsWith('@@ ')) inHunk = true;
    else if (row.startsWith('diff --git ')) inHunk = false;
    else if (inHunk && row.startsWith('-')) removed.set(row.slice(1), (removed.get(row.slice(1)) ?? 0) + 1);
  }
  let line = 0;
  inHunk = false;
  for (const row of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) {
      line = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (row.startsWith('diff --git ')) inHunk = false;
    if (!inHunk) continue;
    if (row.startsWith('+')) {
      const text = row.slice(1);
      const same = removed.get(text) ?? 0;
      if (same) removed.set(text, same - 1);
      else result.add(line);
      line++;
    } else if (row.startsWith(' ')) line++;
  }
  return result;
}

/** Read SVG tags and the line of each quoted attribute value. */
function* svgTags(markup: string) {
  let tagLine = 1;
  let previousTag = 0;
  for (const tag of markup.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<([\w:.-]+)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/g)) {
    const name = tag[1];
    if (!name) continue;
    tagLine += markup.slice(previousTag, tag.index).split('\n').length - 1;
    previousTag = tag.index;
    let line = tagLine;
    let previousValue = 0;
    const attributes = tag[2]!;
    const values: { name: string; value: string; line: number }[] = [];
    for (const attribute of attributes.matchAll(/\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = attribute[2] ?? attribute[3]!;
      const start = attribute.index + attribute[0].length - value.length - 1;
      line += attributes.slice(previousValue, start).split('\n').length - 1;
      previousValue = start;
      values.push({ name: attribute[1]!, value, line });
    }
    const lastLine = tagLine + tag[0].split('\n').length - 1;
    yield { tag: name, attributes: values, firstLine: tagLine, lastLine };
  }
}

/** The new/changed lines, without comments, are the evidence of reuse. */
export function referencesLibrary(
  file: string,
  text: string,
  diff: string,
  sources: string[],
  components: string[],
): boolean {
  const added = addedLineNumbers(diff);
  const clean = withoutComments(text, !/\.css$/i.test(file));
  const additions = clean
    .split('\n')
    .filter((_, index) => added.has(index + 1))
    .join('\n');
  const componentNames = components.flatMap((component) =>
    component
      .split('(')[0]!
      .split(/[+,]/)
      .map((name) => name.trim()),
  );
  for (const component of components) {
    const names = component
      .split('(')[0]!
      .split(/[+,]/)
      .map((name) => name.trim());
    for (const name of names) {
      if (!/^[A-Za-z_][\w-]*$/.test(name)) continue;
      const token = new RegExp(`(?:^|[^\\w-])${name}(?![\\w-])`);
      if (
        additions
          .split('\n')
          .some(
            (line) =>
              token.test(line) &&
              (/\b(?:class(?:Name|List)?|querySelector(?:All)?|getElementsByClassName)\b/i.test(line) ||
                (/\.(?:css|scss)$/i.test(file) && line.includes(`.${name}`))),
          )
      )
        return true;
    }
  }
  for (const binding of clean.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*?\bquerySelector(?:All)?(?:<[^>]*>)?\s*\(\s*["']\.([A-Za-z_][\w-]*)["']/g,
  )) {
    if (!componentNames.includes(binding[2]!)) continue;
    const name = binding[1]!.replace(/[$]/g, '\\$&');
    if (new RegExp(`(?<![\\w$])${name}\\s*(?:\\.|\\[)`).test(additions)) return true;
  }
  const declaredSource = (specifier: string) => {
    const target = posix.normalize(posix.join(posix.dirname(file), specifier));
    return sources.some((source) => {
      if (target === source || target.startsWith(`${source}/`)) return true;
      if (!posix.extname(target))
        return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'].some((extension) => target + extension === source);
      for (const [output, inputs] of [
        ['.js', ['.ts', '.tsx']],
        ['.jsx', ['.tsx']],
        ['.mjs', ['.mts']],
        ['.cjs', ['.cts']],
      ] as const)
        if (target.endsWith(output) && inputs.some((input) => source === target.slice(0, -output.length) + input))
          return true;
      return false;
    });
  };
  const runtimeAdditions = additions
    .replace(/\b(?:import|export)\s+type\s+[^;]*?\s+from\s*["'][^"']+["']\s*;?/g, '')
    .replace(/\bimport\s*\{([^}]*)\}\s*from\s*["'][^"']+["']\s*;?/g, (statement, members: string) =>
      members.split(',').every((member) => /^\s*type\b/.test(member)) ? '' : statement,
    );
  const imports = runtimeAdditions.matchAll(
    /(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|@import\s+(?:url\(\s*)?)["'](\.[^"']+)["']/g,
  );
  for (const match of imports) {
    if (declaredSource(match[1]!)) return true;
  }
  for (const link of additions.matchAll(/<link\b[^>]*\bhref\s*=\s*["'](\.[^"']+)["'][^>]*>/gi)) {
    if (/\brel\s*=\s*["']stylesheet["']/i.test(link[0]) && declaredSource(link[1]!)) return true;
  }
  if (/\.svg$/i.test(file)) {
    for (const { tag, attributes, firstLine, lastLine } of svgTags(clean)) {
      if (tag.split(':').at(-1) !== 'use') continue;
      const href =
        attributes.find(({ name }) => name === 'href') ?? attributes.find(({ name }) => name === 'xlink:href');
      if (!href) continue;
      const source = href.value.trim().split(/[?#]/, 1)[0];
      if (!source || /^(?:\/|[a-z][\w+.-]*:)/i.test(source)) continue;
      if (!declaredSource(source)) continue;
      for (let line = firstLine; line <= lastLine; line++) if (added.has(line)) return true;
    }
  }
  // A previously imported binding counts only when the changed lines use it.
  for (const imported of clean.matchAll(/\bimport\s+([^;]*?)\s+from\s*["'](\.[^"']+)["']/g)) {
    if (!declaredSource(imported[2]!) || /^\s*type\b/.test(imported[1]!)) continue;
    const clause = imported[1]!;
    const names: string[] = [];
    const first = /^\s*([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (first) names.push(first);
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (namespace) names.push(namespace);
    const members = /\{([^}]*)\}/.exec(clause)?.[1];
    if (members)
      for (const item of members.split(',')) {
        const name = item
          .trim()
          .split(/\s+as\s+/)
          .at(-1)
          ?.trim();
        if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.push(name);
      }
    for (const name of names) {
      const escaped = name.replace(/[$]/g, '\\$&');
      if (new RegExp(`(?<![\\w$])${escaped}\\s*(?:\\(|\\.)|<${escaped}(?:\\s|/|>)`).test(additions)) return true;
    }
  }
  return false;
}

function cssHexScanner(librarySource: boolean) {
  let property = '';
  return (line: string, added: boolean): boolean => {
    for (const match of line.matchAll(/[{};]|(?:--[\w-]+|[a-z][\w-]*)\s*:|#[a-f\d]{3,8}(?![\w-])/gi)) {
      const token = match[0];
      if (token === '{' || token === '}' || token === ';') property = '';
      else if (token.endsWith(':')) property = token.slice(0, -1).trim();
      else if (
        property &&
        property !== 'content' &&
        added &&
        !(librarySource && property.startsWith('--')) &&
        hex.test(token)
      )
        return true;
    }
    return false;
  };
}

/** Scan new colours, preserving CSS declaration context across lines. */
export function hasAddedRawHex(file: string, text: string, diff: string, librarySource: boolean): boolean {
  const added = addedLineNumbers(diff);
  const svg = /\.svg$/i.test(file);
  const clean = withoutComments(text, !svg && !/\.css$/i.test(file));
  const css = /\.(?:css|scss)$/i.test(file);
  const html = /\.html$/i.test(file);
  // Dedicated palette/token modules are the definitions consumed by components.
  if (librarySource && /\/(?:tokens?|palette|colou?rs?)\.[cm]?[jt]sx?$/i.test(file)) return false;
  if (svg) {
    const hasCssHex = (content: string, firstLine: number) => {
      const scan = cssHexScanner(librarySource);
      return withoutCssUrls(content)
        .split('\n')
        .some((line, offset) => scan(line, added.has(firstLine + offset)));
    };
    for (const { attributes } of svgTags(clean)) {
      for (const { name, value, line } of attributes) {
        const attribute = name.toLowerCase();
        if (!/^(?:fill|stroke|style|(?:[\w-]+-)?colou?r)$/.test(attribute)) continue;
        const paint = value.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
        if (attribute === 'style') {
          if (hasCssHex(paint, line)) return true;
        } else if (
          withoutCssUrls(paint)
            .split('\n')
            .some((row, offset) => added.has(line + offset) && hashHex.test(row))
        )
          return true;
      }
    }
    let line = 1;
    let previousStart = 0;
    for (const style of clean.matchAll(
      /(<((?:[\w.-]+:)?style)(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/\2\s*>/gi,
    )) {
      const start = style.index + style[1]!.length;
      line += clean.slice(previousStart, start).split('\n').length - 1;
      previousStart = start;
      if (hasCssHex(style[3]!, line)) return true;
    }
    return false;
  }
  const scanCssHex = cssHexScanner(librarySource);
  let inStyle = false;
  let drawingDepth = 0;
  for (const [index, original] of clean.split('\n').entries()) {
    let line = original.replace(/url\(\s*(['"]?)#[a-f\d]{3,8}\1\s*\)/gi, '');
    const opensStyle = html && /<style\b[^>]*>/i.test(line);
    const closesStyle = html && /<\/style\s*>/i.test(line);
    const embeddedCss = html && (inStyle || opensStyle);
    if (embeddedCss) {
      if (opensStyle) line = line.replace(/^[\s\S]*?<style\b[^>]*>/i, '');
      if (closesStyle) line = line.replace(/<\/style\s*>[\s\S]*$/i, '');
      inStyle = !closesStyle;
    }
    if (!css && !embeddedCss) {
      line = line.replace(/\b(?:href|xlink:href)\s*=\s*(['"])#[a-f\d]{3,8}\1/gi, '');
      line = line.replace(/\b(?:querySelector(?:All)?|getElementById)\s*\(\s*(?:"[^"]*"|'[^']*')/gi, '');
      line = line.replace(/https?:\/\/[^\s'"`<>]*#[a-f\d]{3,8}(?![\w-])/gi, '');
      if (html && !/\b(?:style|fill|stroke|color|colour|stop-color)\s*=/i.test(line)) continue;
      const drawing =
        /\b(?:rectangle|circle|ellipse|polygon|triangle|lineStyle|fillStyle|setFillStyle|setTint)\s*\(/i.exec(line);
      const inDrawing = drawingDepth > 0 || drawing !== null;
      const scan = drawingDepth > 0 ? line : drawing ? line.slice(drawing.index) : '';
      for (const char of scan) {
        if (char === '(') drawingDepth++;
        else if (char === ')') drawingDepth = Math.max(0, drawingDepth - 1);
      }
      if (
        added.has(index + 1) &&
        (hashHex.test(line) ||
          (numericHex.test(line) && (inDrawing || /colou?r|tint|fill|stroke|background|shadow|palette/i.test(line))))
      )
        return true;
      continue;
    }
    if (scanCssHex(line, added.has(index + 1))) return true;
  }
  return false;
}
