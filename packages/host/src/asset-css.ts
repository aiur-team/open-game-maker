import { generate, ident, parse, walk, type CssNode, type FunctionNode, type Url } from 'css-tree';

/** The resolver must authorize every URL and bound the response while reading it. */
export interface CssAsset {
  bytes: ArrayBuffer;
  contentType: string;
}

export interface CssRewriteOptions {
  /** Absolute build directory URL; same-origin content-addressed /a/ assets are also allowed. */
  scope: string;
  resolve: (url: string, kind: 'stylesheet' | 'asset', maximumBytes: number) => Promise<CssAsset>;
  maxResources?: number;
  maxDepth?: number;
  maxBytes?: number;
  /** Inline CSS is rewritten without fetching the synthetic entry stylesheet. */
  inline?: { source: string; declarations: boolean };
  /** Only use when the frame CSP independently blocks all non-blob network loads. */
  allowDynamicWithCsp?: boolean;
}

export interface RewrittenCss {
  url: string;
  text: string;
  /** Revokes every URL produced by this rewrite. Call when the frame is disposed. */
  dispose(): void;
}

const allowedAtRules = new Set([
  'import',
  'charset',
  'media',
  'supports',
  'layer',
  'container',
  'scope',
  'font-face',
  'font-feature-values',
  'font-palette-values',
  'keyframes',
  '-webkit-keyframes',
  'page',
  'property',
  'counter-style',
  'starting-style',
]);
const imageFunctions = new Set(['image-set', '-webkit-image-set', 'image', 'cross-fade', '-webkit-cross-fade']);
const safeStringFunctions = new Set(['local', 'format', 'tech', 'type', 'counter', 'counters', 'symbols']);
// A CSS AST can be over 100 times larger than its source. Bound it before parsing.
const MAX_STYLESHEET_BYTES = 128 * 1024;
const MAX_TOTAL_STYLESHEET_BYTES = 512 * 1024;

function normalizeUrlFunction(node: FunctionNode): Url {
  const rendered = node.children
    .toArray()
    .map((child) => generate(child))
    .join('');
  const parsed = parse(`url(${rendered})`, {
    context: 'value',
    onParseError(error) {
      throw error;
    },
  });
  if (parsed.type !== 'Value' || parsed.children.size !== 1 || parsed.children.first?.type !== 'Url') {
    throw new Error('Invalid CSS URL');
  }
  return parsed.children.first;
}

/**
 * Rewrite a stylesheet and its imports to blob URLs. Unknown or dynamic syntax is
 * rejected: accepting it could allow a browser to fetch a URL without the broker.
 */
export async function rewriteCssAssets(entryUrl: string, options: CssRewriteOptions): Promise<RewrittenCss> {
  const scope = new URL(options.scope);
  if (
    !['http:', 'https:'].includes(scope.protocol) ||
    !scope.pathname.endsWith('/') ||
    scope.search ||
    scope.hash ||
    scope.username ||
    scope.password
  )
    throw new Error('Invalid CSS asset scope');
  const maxResources = options.maxResources ?? 256;
  const maxDepth = options.maxDepth ?? 16;
  const maxBytes = options.maxBytes ?? 64 * 1024 * 1024;
  if (![maxResources, maxDepth, maxBytes].every((n) => Number.isSafeInteger(n) && n > 0)) {
    throw new Error('Invalid CSS resource limit');
  }
  let count = 0;
  let totalBytes = 0;
  let stylesheetBytes = 0;
  const objectUrls: string[] = [];
  const createObjectUrl = URL.createObjectURL.bind(URL);
  const revokeObjectUrl = URL.revokeObjectURL.bind(URL);
  const active = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let disposed = false;
  let entryText = '';
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const url of objectUrls) {
      try {
        revokeObjectUrl(url);
      } catch {
        // Continue releasing the other resources.
      }
    }
  };
  const scoped = (reference: string, base: string): string => {
    const url = new URL(reference, base);
    // Encoded path separators can be interpreted differently by downstream servers.
    const inBuild = url.pathname.startsWith(scope.pathname);
    const shared = /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname);
    if (
      url.origin !== scope.origin ||
      url.username ||
      url.password ||
      (!inBuild && !shared) ||
      /%2f|%5c/i.test(url.pathname)
    ) {
      throw new Error('CSS asset URL is outside its scope');
    }
    return url.href;
  };
  const request = async (url: string, kind: 'stylesheet' | 'asset'): Promise<CssAsset> => {
    if (++count > maxResources) throw new Error('CSS resource limit exceeded');
    const remaining = Math.min(
      maxBytes - totalBytes,
      kind === 'stylesheet' ? Math.min(MAX_STYLESHEET_BYTES, MAX_TOTAL_STYLESHEET_BYTES - stylesheetBytes) : maxBytes,
    );
    if (remaining <= 0) throw new Error('CSS byte limit exceeded');
    const asset = await options.resolve(url, kind, remaining);
    totalBytes += asset.bytes.byteLength;
    if (kind === 'stylesheet') stylesheetBytes += asset.bytes.byteLength;
    if (asset.bytes.byteLength > remaining || totalBytes > maxBytes) throw new Error('CSS byte limit exceeded');
    return asset;
  };
  const makeUrl = (bytes: BlobPart, type: string): string => {
    const url = createObjectUrl(new Blob([bytes], { type }));
    objectUrls.push(url);
    return url;
  };
  const rewriteAsset = async (reference: string, base: string): Promise<string> => {
    // Fragment-only CSS URLs refer to the current document, not an external asset.
    if (reference.startsWith('#') || /^data:image\/(?:png|gif|jpeg|webp|avif|svg\+xml)(?:;|,)/iu.test(reference))
      return reference;
    const target = scoped(reference, base);
    const asset = await request(target, 'asset');
    return makeUrl(asset.bytes, asset.contentType) + new URL(target).hash;
  };
  const processSheet = async (url: string, depth: number): Promise<string> => {
    if (depth > maxDepth) throw new Error('CSS import depth exceeded');
    if (active.has(url)) throw new Error('CSS import cycle');
    active.add(url);
    try {
      const inline = depth === 1 ? options.inline : undefined;
      const source = inline?.source ?? decoder.decode((await request(url, 'stylesheet')).bytes);
      if (inline && new TextEncoder().encode(source).byteLength > MAX_STYLESHEET_BYTES)
        throw new Error('CSS byte limit exceeded');
      const css = inline?.declarations ? `x{${source}}` : source;
      const ast = parse(css, {
        parseCustomProperty: true,
        onParseError(error) {
          throw error;
        },
      });
      const imports = new Set<CssNode>();
      const actions: Array<() => Promise<void>> = [];
      walk(ast, function (node, item, list) {
        if (node.type === 'Raw') throw new Error('Unsupported CSS syntax');
        if (node.type === 'Atrule') {
          const name = ident.decode(node.name).toLowerCase();
          if (!allowedAtRules.has(name)) throw new Error(`Unsupported CSS at-rule: ${name}`);
          if (name === 'import') {
            if (node.block || !node.prelude || node.prelude.type !== 'AtrulePrelude')
              throw new Error('Invalid CSS import');
            let source = node.prelude.children.first;
            if (source?.type === 'Function' && ident.decode(source.name).toLowerCase() === 'url') {
              const replacement = normalizeUrlFunction(source);
              node.prelude.children.shift();
              node.prelude.children.prependData(replacement);
              source = replacement;
            }
            if (!source || (source.type !== 'String' && source.type !== 'Url'))
              throw new Error('Unsupported CSS import');
            imports.add(source);
            actions.push(async () => {
              const importUrl = scoped(source.value, url);
              source.value = await processSheet(importUrl, depth + 1);
            });
          }
        }
        if (node.type === 'Function') {
          const name = ident.decode(node.name).toLowerCase();
          if (!options.allowDynamicWithCsp && (name === 'var' || name === 'attr' || name === 'env'))
            throw new Error(`Unsupported dynamic CSS: ${name}`);
          // Escaped url() and src() are parsed as generic functions by css-tree.
          if (name === 'url' || name === 'src') {
            const replacement = normalizeUrlFunction(node);
            if (!item || !list) throw new Error('Invalid CSS URL position');
            item.data = replacement;
            actions.push(async () => {
              replacement.value = await rewriteAsset(replacement.value, url);
            });
            return this.skip;
          }
        }
        if (node.type === 'Url' && !imports.has(node)) {
          actions.push(async () => {
            node.value = await rewriteAsset(node.value, url);
          });
        }
        if (node.type === 'String' && !imports.has(node)) {
          const parent = this.function;
          if (parent?.type === 'Function') {
            const name = ident.decode(parent.name).toLowerCase();
            if (imageFunctions.has(name)) {
              actions.push(async () => {
                node.value = await rewriteAsset(node.value, url);
              });
            } else if (
              !safeStringFunctions.has(name) &&
              !(options.allowDynamicWithCsp && ['var', 'env', 'attr'].includes(name))
            ) {
              throw new Error(`Unsupported CSS string function: ${name}`);
            }
          }
        }
      });
      for (const action of actions) await action();
      const output = generate(ast);
      if (depth === 1) entryText = inline?.declarations ? output.slice(2, -1) : output;
      return makeUrl(output, 'text/css');
    } finally {
      active.delete(url);
    }
  };
  try {
    const url = await processSheet(scoped(entryUrl, scope.href), 1);
    return { url, text: entryText, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
