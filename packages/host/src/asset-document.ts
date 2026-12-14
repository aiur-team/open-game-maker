import { parse, serialize, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { ident, parse as parseCss, tokenize, tokenTypes, walk as walkCss } from 'css-tree';
import { checkSvgElement, SVG_NAMESPACE } from './asset-svg.js';

const MAX_INLINE_CSS = 128 * 1024;
const MAX_TOTAL_INLINE_CSS = 512 * 1024;
const MAX_INLINE_CSS_TOKENS = 32_768;
const MAX_INLINE_CSS_DEPTH = 128;
const SAFE_AT_RULES = new Set([
  'media',
  'supports',
  'layer',
  'container',
  'font-face',
  'keyframes',
  '-webkit-keyframes',
  'starting-style',
]);
const SAFE_FUNCTIONS = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
  'color-mix',
  'light-dark',
  'var',
  'env',
  'attr',
  'local',
  'format',
  'tech',
  'calc',
  'min',
  'max',
  'clamp',
  'round',
  'mod',
  'rem',
  'abs',
  'sign',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'pow',
  'sqrt',
  'hypot',
  'log',
  'exp',
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'repeating-linear-gradient',
  'repeating-radial-gradient',
  'repeating-conic-gradient',
  'matrix',
  'matrix3d',
  'translate',
  'translatex',
  'translatey',
  'translatez',
  'translate3d',
  'scale',
  'scalex',
  'scaley',
  'scalez',
  'scale3d',
  'rotate',
  'rotatex',
  'rotatey',
  'rotatez',
  'rotate3d',
  'skew',
  'skewx',
  'skewy',
  'perspective',
  'cubic-bezier',
  'steps',
  'linear',
  'blur',
  'brightness',
  'contrast',
  'drop-shadow',
  'grayscale',
  'hue-rotate',
  'invert',
  'opacity',
  'saturate',
  'sepia',
  'polygon',
  'circle',
  'ellipse',
  'inset',
  'xywh',
  'rect',
  'path',
]);

function checkInlineCss(
  value: string,
  stylesheet: boolean,
  checkUrl: (url: string, stylesheet?: boolean) => void,
): boolean {
  const stack: number[] = [];
  let tokens = 0;
  let hasResource = false;
  tokenize(value, (type, start, end) => {
    if (++tokens > MAX_INLINE_CSS_TOKENS) throw new Error('inline CSS token limit exceeded');
    if (type === tokenTypes.BadString || type === tokenTypes.BadUrl) throw new Error('unsupported inline CSS');
    if (type === tokenTypes.Comment && !value.slice(start, end).endsWith('*/')) throw new Error('malformed inline CSS');
    if (type === tokenTypes.String) {
      const token = value.slice(start, end);
      let escapes = 0;
      for (let i = token.length - 2; i >= 0 && token[i] === '\\'; i -= 1) escapes += 1;
      if (token.length < 2 || token.at(-1) !== token[0] || escapes % 2 !== 0) throw new Error('malformed inline CSS');
    }
    if (type === tokenTypes.Function || type === tokenTypes.LeftParenthesis) stack.push(tokenTypes.RightParenthesis);
    if (type === tokenTypes.LeftSquareBracket) stack.push(tokenTypes.RightSquareBracket);
    if (type === tokenTypes.LeftCurlyBracket) stack.push(tokenTypes.RightCurlyBracket);
    if (stack.length > MAX_INLINE_CSS_DEPTH) throw new Error('inline CSS nesting limit exceeded');
    if ([tokenTypes.RightParenthesis, tokenTypes.RightSquareBracket, tokenTypes.RightCurlyBracket].includes(type)) {
      if (stack.pop() !== type) throw new Error('malformed inline CSS');
    }
  });
  if (stack.length) throw new Error('malformed inline CSS');
  const ast = parseCss(value, {
    context: stylesheet ? 'stylesheet' : 'declarationList',
    parseCustomProperty: true,
    onParseError(error) {
      throw error;
    },
  });
  walkCss(ast, function (node, _item, list) {
    if (node.type === 'Raw') throw new Error('unsupported inline CSS');
    if (node.type === 'Url') {
      checkUrl(node.value);
      hasResource = true;
    }
    if (node.type === 'Atrule') {
      const name = ident.decode(node.name).toLowerCase();
      if (name === 'import' && stylesheet) {
        const source = node.prelude?.type === 'AtrulePrelude' ? node.prelude.children.first : undefined;
        if (node.block || (source?.type !== 'String' && source?.type !== 'Url'))
          throw new Error('unsupported inline CSS import');
        checkUrl(source.value, true);
        hasResource = true;
      } else if (!SAFE_AT_RULES.has(name)) {
        throw new Error('unsupported inline CSS at-rule');
      }
    }
    if (node.type === 'Function') {
      const name = ident.decode(node.name).toLowerCase();
      const importCondition =
        (name === 'layer' || name === 'supports') &&
        list === this.atrulePrelude?.children &&
        this.atrule &&
        ident.decode(this.atrule.name).toLowerCase() === 'import';
      if (!importCondition && !SAFE_FUNCTIONS.has(name)) throw new Error('unsupported inline CSS function');
      if (
        name === 'attr' &&
        node.children
          .toArray()
          .some(
            (child, index) =>
              index > 0 && child.type === 'Identifier' && ident.decode(child.name).toLowerCase() === 'url',
          )
      )
        throw new Error('unsupported inline CSS resource attribute');
    }
  });
  return hasResource;
}

export type PreparedAssetScript = {
  kind: 'classic' | 'module';
  timing?: 'async' | 'defer';
  marker: string;
  sourceOffset: number;
  src?: string;
  source?: string;
  integrity?: string;
  crossOrigin?: 'anonymous';
};

export type PreparedAssetResource = {
  kind: 'stylesheet' | 'modulepreload' | 'image' | 'media' | 'poster' | 'inline-style';
  marker: string;
  sourceOffset: number;
  src: string;
  attribute?: 'src' | 'poster';
  rel?: 'stylesheet' | 'modulepreload';
  integrity?: string;
  crossOrigin?: 'anonymous';
  media?: string;
  type?: string;
  css?: string;
  inlineTarget?: 'attribute' | 'element';
};

/**
 * Parse without creating DOM nodes or starting browser requests. Scripts and links are inert comment markers;
 * media elements retain only a reserved marker, not their network-bearing attributes. Both descriptor lists preserve
 * source order and locations. A bootstrap must authenticate every resource, verify integrity, restore media attributes,
 * implement browser execution and stylesheet semantics, and apply its own CSP before running any script.
 * Unsupported content is rejected rather than returned for the browser to load on its own.
 */
export function prepareAssetDocument(
  html: string,
  rootUrl: string,
): { markup: string; scripts: PreparedAssetScript[]; resources: PreparedAssetResource[] } {
  if (html.length > 4 * 1024 * 1024) throw new Error('game document too large');
  // Bound parser allocations before parse5 constructs a tree. This is conservative
  // for literal '<' in text and scripts, but keeps hostile documents bounded.
  let possibleTags = 0;
  for (const char of html) {
    if (char === '<' && ++possibleTags > 20_000) throw new Error('too many game document elements');
  }
  const root = new URL(rootUrl);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password
  )
    throw new TypeError('invalid asset root');
  let invalid = false;
  const document = parse(html, {
    sourceCodeLocationInfo: true,
    onParseError: (error) => {
      // Games-host prepends its trusted observer and preview scripts before an explicit head.
      // parse5 recovers that layout just as the browser does; the resulting tree is still fully sanitized.
      if (error.code !== 'missing-doctype' && error.code !== 'misplaced-start-tag-for-head-element') invalid = true;
    },
  });
  if (invalid) throw new Error('invalid game document');

  const tags = new Set([
    'html',
    'head',
    'body',
    'meta',
    'title',
    'style',
    'script',
    'div',
    'span',
    'p',
    'main',
    'article',
    'header',
    'footer',
    'section',
    'aside',
    'nav',
    'canvas',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'ul',
    'ol',
    'li',
    'button',
    'label',
    'small',
    'strong',
    'em',
    'b',
    'i',
    'br',
    'hr',
    'pre',
    'code',
    'input',
    'select',
    'option',
    'textarea',
    'link',
    'img',
    'video',
    'audio',
    'source',
  ]);
  const attributes = new Set([
    'id',
    'class',
    'title',
    'lang',
    'dir',
    'role',
    'tabindex',
    'hidden',
    'draggable',
    'translate',
    'width',
    'height',
    'name',
    'type',
    'value',
    'placeholder',
    'checked',
    'disabled',
    'selected',
    'min',
    'max',
    'step',
    'for',
    'rows',
    'cols',
    'maxlength',
    'autocomplete',
  ]);
  let inlineCssBytes = 0;
  const safeStyle = (value: string, stylesheet: boolean) => {
    inlineCssBytes += value.length;
    if (value.length > MAX_INLINE_CSS || inlineCssBytes > MAX_TOTAL_INLINE_CSS)
      throw new Error('inline CSS size limit exceeded');
    const control = [...value].some((char) => {
      const code = char.charCodeAt(0);
      return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
    });
    if (control) throw new Error('unsupported inline CSS');
    return checkInlineCss(value, stylesheet, (url, isImport) => {
      if (isImport || (!url.startsWith('#') && !/^data:image\/(?:png|gif|jpeg|webp|avif|svg\+xml)(?:;|,)/iu.test(url)))
        scopedUrl(url, true);
    });
  };
  const text = (element: Html.Element) =>
    element.childNodes.map((node) => ('value' in node ? node.value : '')).join('');
  const items: { script: Omit<PreparedAssetScript, 'marker'>; marker: Html.CommentNode }[] = [];
  const resources: PreparedAssetResource[] = [];
  let markerCount = 0;
  const scopedUrl = (value: string, allowShared = false): string => {
    const url = new URL(value, root);
    const inBuild = url.pathname.startsWith(root.pathname);
    const shared = allowShared && /^\/a\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname);
    const parts = inBuild ? url.pathname.slice(root.pathname.length).split('/').map(decodeURIComponent) : [];
    if (
      url.origin !== root.origin ||
      (!inBuild && !shared) ||
      url.username ||
      url.password ||
      parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/u.test(part) || part.includes('\0'))
    )
      throw new Error('resource outside selected build');
    return url.href;
  };
  const anonymous = (value: string | undefined): 'anonymous' | undefined => {
    if (value === undefined) return undefined;
    if (!['', 'anonymous'].includes(value.toLowerCase())) throw new Error('unsupported resource credentials');
    return 'anonymous';
  };

  const walk = (parent: Html.ParentNode): void => {
    for (let i = 0; i < parent.childNodes.length; i += 1) {
      const node = parent.childNodes[i]!;
      if (node.nodeName === '#comment') {
        parent.childNodes.splice(i--, 1);
        continue;
      }
      if (!('tagName' in node)) continue;
      if (node.namespaceURI === SVG_NAMESPACE) {
        checkSvgElement(node, (css) => safeStyle(css, false));
        walk(node);
        continue;
      }
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(node.tagName))
        throw new Error('unsupported game document element');
      if (node.attrs.some((attr) => attr.name === 'data-ogm-resource')) throw new Error('reserved resource marker');
      if (node.tagName === 'script') {
        const attrs = new Map(node.attrs.map((attr) => [attr.name, attr.value]));
        if (
          node.attrs.some(
            (attr) =>
              !['src', 'type', 'integrity', 'crossorigin', 'async', 'defer'].includes(attr.name) || attr.namespace,
          )
        )
          throw new Error('unsupported script attribute');
        const type = (attrs.get('type') ?? '').trim().toLowerCase();
        if (!['', 'module', 'text/javascript', 'application/javascript'].includes(type))
          throw new Error('unsupported script type');
        const source = text(node);
        const src = attrs.get('src');
        const crossOrigin = anonymous(attrs.get('crossorigin'));
        if (src !== undefined && source.trim()) throw new Error('external script has inline content');
        if (src === undefined && attrs.has('integrity')) throw new Error('inline script has integrity');
        let address: string | undefined;
        if (src !== undefined) address = scopedUrl(src, true);
        const offset = node.sourceCodeLocation?.startOffset;
        if (offset === undefined) throw new Error('missing script location');
        const marker: Html.CommentNode = { nodeName: '#comment', data: '', parentNode: parent };
        const integrity = attrs.get('integrity');
        items.push({
          marker,
          script: {
            kind: type === 'module' ? 'module' : 'classic',
            timing:
              (address !== undefined || type === 'module') && attrs.has('async')
                ? 'async'
                : address !== undefined && type !== 'module' && attrs.has('defer')
                  ? 'defer'
                  : undefined,
            sourceOffset: offset,
            ...(address === undefined ? { source } : { src: address }),
            ...(integrity === undefined ? {} : { integrity }),
            ...(crossOrigin === undefined ? {} : { crossOrigin }),
          },
        });
        parent.childNodes[i] = marker;
        continue;
      }
      if (node.tagName === 'link') {
        const attrs = new Map(node.attrs.map((attr) => [attr.name, attr.value]));
        const rel = (attrs.get('rel') ?? '').trim().toLowerCase().replace(/\s+/gu, ' ');
        // Assets load through their consumers. A frame has no browser-tab icon.
        if (
          [
            'preload',
            'icon',
            'shortcut icon',
            'apple-touch-icon',
            'apple-touch-icon-precomposed',
            'mask-icon',
          ].includes(rel)
        ) {
          parent.childNodes.splice(i--, 1);
          continue;
        }
        if (
          node.attrs.some(
            (attr) =>
              !['href', 'rel', 'integrity', 'crossorigin', 'media', 'type'].includes(attr.name) || attr.namespace,
          )
        )
          throw new Error('unsupported link attribute');
        if (rel !== 'stylesheet' && rel !== 'modulepreload') throw new Error('unsupported link relation');
        const href = attrs.get('href');
        if (href === undefined) throw new Error('missing link target');
        const sourceOffset = node.sourceCodeLocation?.startOffset;
        if (sourceOffset === undefined) throw new Error('missing resource location');
        const marker = `ogm-resource:${markerCount++}`;
        const integrity = attrs.get('integrity');
        const crossOrigin = anonymous(attrs.get('crossorigin'));
        const media = attrs.get('media');
        const type = attrs.get('type');
        resources.push({
          kind: rel,
          rel,
          src: scopedUrl(href, true),
          marker,
          sourceOffset,
          ...(integrity === undefined ? {} : { integrity }),
          ...(crossOrigin === undefined ? {} : { crossOrigin }),
          ...(media === undefined ? {} : { media }),
          ...(type === undefined ? {} : { type }),
        });
        parent.childNodes[i] = { nodeName: '#comment', data: marker, parentNode: parent };
        continue;
      }
      if (['img', 'audio', 'video', 'source'].includes(node.tagName)) {
        if (node.tagName === 'source' && (!('tagName' in parent) || !['audio', 'video'].includes(parent.tagName)))
          throw new Error('unsupported source element');
        const attrs = new Map(node.attrs.map((attr) => [attr.name, attr.value]));
        const crossOrigin = anonymous(attrs.get('crossorigin'));
        const sourceOffset = node.sourceCodeLocation?.startOffset;
        if (sourceOffset === undefined) throw new Error('missing resource location');
        const candidates: readonly ('src' | 'poster')[] = node.tagName === 'video' ? ['src', 'poster'] : ['src'];
        const targets = candidates.flatMap((attribute) => {
          const value = attrs.get(attribute);
          if (
            node.tagName === 'img' &&
            attribute === 'src' &&
            value !== undefined &&
            /^data:image\/(?:png|gif|jpeg|webp|avif|svg\+xml)(?:;|,)/iu.test(value)
          )
            return [];
          return value === undefined ? [] : [{ attribute, src: scopedUrl(value, true) }];
        });
        if (targets.length) {
          const marker = `ogm-resource:${markerCount++}`;
          for (const target of targets)
            resources.push({
              kind: target.attribute === 'poster' ? 'poster' : node.tagName === 'img' ? 'image' : 'media',
              marker,
              sourceOffset,
              ...target,
              ...(crossOrigin === undefined ? {} : { crossOrigin }),
            });
          node.attrs = node.attrs.filter((attr) => !candidates.includes(attr.name as 'src' | 'poster'));
          node.attrs.push({ name: 'data-ogm-resource', value: marker });
        }
      }
      const inlineStyles: { css: string; inlineTarget: 'attribute' | 'element' }[] = [];
      for (const attr of node.attrs) {
        if (attr.namespace || attr.name.startsWith('on')) throw new Error('unsupported game document attribute');
        if (
          node.tagName === 'img' &&
          attr.name === 'src' &&
          /^data:image\/(?:png|gif|jpeg|webp|avif|svg\+xml)(?:;|,)/iu.test(attr.value)
        )
          continue;
        if (attr.name === 'style') {
          if (safeStyle(attr.value, false)) inlineStyles.push({ css: attr.value, inlineTarget: 'attribute' });
        } else if (node.tagName === 'meta' && ['charset', 'name', 'content'].includes(attr.name)) continue;
        else if (
          ['img', 'audio', 'video', 'source'].includes(node.tagName) &&
          [
            'crossorigin',
            'alt',
            'controls',
            'autoplay',
            'muted',
            'loop',
            'playsinline',
            'preload',
            'loading',
            'decoding',
          ].includes(attr.name)
        )
          continue;
        else if (
          !attributes.has(attr.name) &&
          !/^aria-[a-z0-9_-]+$/u.test(attr.name) &&
          !/^data-[a-z0-9_-]+$/u.test(attr.name)
        )
          throw new Error('unsupported game document attribute');
      }
      if (node.tagName === 'style') {
        const css = text(node);
        if (safeStyle(css, true)) inlineStyles.push({ css, inlineTarget: 'element' });
      }
      if (inlineStyles.length) {
        const existing = node.attrs.find((attr) => attr.name === 'data-ogm-resource');
        const marker = existing?.value ?? `ogm-resource:${markerCount++}`;
        if (!existing) node.attrs.push({ name: 'data-ogm-resource', value: marker });
        const sourceOffset = node.sourceCodeLocation?.startOffset;
        if (sourceOffset === undefined) throw new Error('missing resource location');
        for (const style of inlineStyles) {
          resources.push({ kind: 'inline-style', marker, sourceOffset, src: root.href, ...style });
          if (style.inlineTarget === 'attribute') node.attrs = node.attrs.filter((attr) => attr.name !== 'style');
          else node.childNodes = [];
        }
      }
      walk(node);
    }
  };
  walk(document);
  items.sort((a, b) => a.script.sourceOffset - b.script.sourceOffset);
  const scripts = items.map(({ script, marker }, index) => {
    const name = `ogm-script:${index}`;
    marker.data = name;
    return { ...script, marker: name };
  });
  resources.sort((a, b) => a.sourceOffset - b.sourceOffset);
  return { markup: serialize(document), scripts, resources };
}
