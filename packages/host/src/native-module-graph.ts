import { init, parse } from 'es-module-lexer';
import { decodeModuleSpecifier } from './module-specifier.js';

const MAX_IMPORTS_PER_MODULE = 8192;
const MAX_REWRITTEN_CHARS = 32 * 1024 * 1024;
const MAX_GRAPH_CHARS = 64 * 1024 * 1024;
const MAX_GRAPH_MODULES = 2048;
const MAX_MODULE_URL_CHARS = 8192;
const MAX_CONCURRENT_MODULES = 4;

export interface ModuleHooks {
  resolve(id: string, parent: string, defaultResolve: (id: string, parent: string) => string): string;
  source(url: string, options: RequestInit): Promise<{ type: string; source: string | WebAssembly.Module }>;
}

/** Prepare a finite static graph before installing a native import map in the opaque frame. */
export async function prepareNativeModuleGraph(
  entry: string,
  hooks: ModuleHooks,
  resolve: (id: string, parent: string) => string,
  integrity: Readonly<Record<string, string>> = {},
  runtime?: {
    importName: string;
    metaName: string;
    helperUrl: string;
    existing: ReadonlyMap<string, string>;
    remainingChars: number;
    metaUrls?: ReadonlyMap<string, string>;
  },
): Promise<{ entry: string; imports: Record<string, string>; retainedChars: number; dispose(): void }> {
  await init;
  const sources = new Map<string, { source: string; type: 'js' | 'json' }>();
  const entryUrl = hooks.resolve(entry, entry, resolve);
  if (entryUrl.length > MAX_MODULE_URL_CHARS) throw new Error('module URL too long');
  const queue = runtime?.existing.has(entryUrl) ? [] : [entryUrl];
  const scheduled = new Set([entryUrl]);
  let graphChars = 0;
  const graphLimit = Math.min(MAX_GRAPH_CHARS, runtime?.remainingChars ?? MAX_GRAPH_CHARS);
  while (queue.length) {
    const batch = queue.splice(0, MAX_CONCURRENT_MODULES);
    const modules = await Promise.all(batch.map((url) => hooks.source(url, { integrity: integrity[url] ?? '' })));
    for (let index = 0; index < batch.length; index++) {
      const url = batch[index]!;
      const module = modules[index]!;
      if ((module.type !== 'js' && module.type !== 'json') || typeof module.source !== 'string')
        throw new Error('unsupported module type');
      if (module.type === 'json') {
        graphChars += module.source.length;
        if (graphChars > graphLimit) throw new Error('rewritten module graph too large');
        sources.set(url, { source: module.source, type: 'json' });
        continue;
      }
      let possibleImports = 0;
      const tokens = /\b(?:import|export)\b/gu;
      while (tokens.exec(module.source)) {
        possibleImports += 1;
        if (possibleImports > MAX_IMPORTS_PER_MODULE) throw new Error('too many module imports');
      }
      const [imports] = parse(module.source, url);
      if (imports.length > MAX_IMPORTS_PER_MODULE) throw new Error('too many module imports');
      if (runtime && (module.source.includes(runtime.importName) || module.source.includes(runtime.metaName)))
        throw new Error('module conflicts with loader bindings');
      const parts: string[] = [];
      let cursor = 0;
      let size = module.source.length;
      for (const item of imports) {
        if (runtime && (item.t === 2 || item.t === 3)) {
          const start = item.ss;
          const end = item.t === 2 ? item.d : item.se;
          const name = item.t === 2 ? runtime.importName : runtime.metaName;
          const value = `${name}${item.t === 2 ? '.bind(null,' : '('}${JSON.stringify(item.t === 3 ? (runtime.metaUrls?.get(url) ?? url) : url)})`;
          size += value.length - (end - start);
          if (size > MAX_REWRITTEN_CHARS) throw new Error('rewritten module too large');
          parts.push(module.source.slice(cursor, start), value);
          cursor = end;
          continue;
        }
        const raw = module.source.slice(item.s, item.e);
        // The lexer's decoder uses eval, which a strict CSP disallows.
        const specifier = item.n ?? decodeModuleSpecifier(raw);
        if (item.t !== 1 || specifier === undefined)
          throw new Error('dynamic imports, import.meta and import attributes require authenticated rewriting');
        const dependency = hooks.resolve(specifier, url, resolve);
        if (dependency.length > MAX_MODULE_URL_CHARS) throw new Error('module URL too long');
        if (!scheduled.has(dependency) && !runtime?.existing.has(dependency)) {
          if (scheduled.size >= MAX_GRAPH_MODULES) throw new Error('too many graph modules');
          scheduled.add(dependency);
          queue.push(dependency);
        }
        const start = item.s - 1;
        const end = item.e + 1;
        const value = JSON.stringify(dependency);
        size += value.length - (end - start);
        if (size > MAX_REWRITTEN_CHARS) throw new Error('rewritten module too large');
        parts.push(module.source.slice(cursor, start), value);
        cursor = end;
      }
      parts.push(module.source.slice(cursor));
      if (runtime) {
        const prefix = `import { dynamic as ${runtime.importName}, meta as ${runtime.metaName} } from ${JSON.stringify(runtime.helperUrl)};\n`;
        size += prefix.length;
        if (size > MAX_REWRITTEN_CHARS) throw new Error('rewritten module too large');
        if (parts[0]!.startsWith('#!')) {
          const end = parts[0]!.indexOf('\n');
          if (end < 0) parts[0] += `\n${prefix}`;
          else parts[0] = parts[0]!.slice(0, end + 1) + prefix + parts[0]!.slice(end + 1);
        } else parts.unshift(prefix);
      }
      graphChars += size;
      if (graphChars > graphLimit) throw new Error('rewritten module graph too large');
      sources.set(url, { source: parts.join(''), type: 'js' });
    }
  }
  const created: string[] = [];
  try {
    const imports: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [url, module] of sources) {
      const blob = URL.createObjectURL(
        new Blob([module.source], { type: module.type === 'json' ? 'application/json' : 'text/javascript' }),
      );
      created.push(blob);
      imports[url] = blob;
    }
    return {
      entry: imports[entryUrl] ?? runtime?.existing.get(entryUrl) ?? '',
      imports,
      retainedChars: graphChars,
      dispose: () => created.forEach((url) => URL.revokeObjectURL(url)),
    };
  } catch (error) {
    created.forEach((url) => URL.revokeObjectURL(url));
    throw error;
  }
}
