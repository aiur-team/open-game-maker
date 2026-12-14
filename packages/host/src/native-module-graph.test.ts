import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createModuleHooks } from './module-source.js';
import { prepareNativeModuleGraph } from './native-module-graph.js';

const root = 'https://games.example.test/r/game/build/';
const encode = (source: string) => new TextEncoder().encode(source).buffer;
const resolve = (name: string, parent: string) => new URL(name === 'alias' ? './b.js' : name, parent).href;
afterEach(() => vi.unstubAllGlobals());

it('rewrites a cyclic graph to canonical import-map keys without duplicating modules', async () => {
  const contents: string[] = [];
  const revoke = vi.fn();
  const OriginalUrl = URL;
  vi.stubGlobal(
    'URL',
    class extends OriginalUrl {
      static createObjectURL(blob: Blob) {
        contents.push((blob as unknown as { source: string }).source);
        return `blob:${contents.length}`;
      }
      static revokeObjectURL = revoke;
    },
  );
  vi.stubGlobal(
    'Blob',
    class {
      source: string;
      constructor(parts: string[]) {
        this.source = parts.join('');
      }
    },
  );
  const modules: Record<string, string> = {
    'a.js': "import { b } from 'alias'; export let a = b;",
    'b.js': "import { a } from './a.js'; export const b = () => a;",
  };
  const read = vi.fn(async (path: string) => encode(modules[path]!));
  const graph = await prepareNativeModuleGraph(`${root}a.js`, createModuleHooks(root, { read }), resolve);
  expect(graph.entry).toBe('blob:1');
  expect(graph.imports).toEqual({ [`${root}a.js`]: 'blob:1', [`${root}b.js`]: 'blob:2' });
  expect(contents).toEqual([
    `import { b } from "${root}b.js"; export let a = b;`,
    `import { a } from "${root}a.js"; export const b = () => a;`,
  ]);
  expect(read).toHaveBeenCalledTimes(2);
  graph.dispose();
  expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']]);
});

it('fetches independent dependencies concurrently within the broker limit', async () => {
  const OriginalUrl = URL;
  let nextBlob = 0;
  vi.stubGlobal(
    'URL',
    class extends OriginalUrl {
      static createObjectURL() {
        return `blob:${++nextBlob}`;
      }
      static revokeObjectURL() {}
    },
  );
  let inFlight = 0;
  let peak = 0;
  const hooks = {
    resolve: (id: string, parent: string) => resolve(id, parent),
    async source(url: string) {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((done) => setTimeout(done, 5));
      inFlight--;
      return {
        type: 'js',
        source: url.endsWith('/a.js')
          ? Array.from({ length: 6 }, (_, i) => `import './${i}.js';`).join('\n')
          : 'export {};',
      };
    },
  };
  const graph = await prepareNativeModuleGraph(`${root}a.js`, hooks, resolve);
  expect(Object.keys(graph.imports)).toHaveLength(7);
  expect(peak).toBe(4);
  graph.dispose();
});

it.each(["import('./later.js')", 'console.log(import.meta.url)'])(
  'fails closed before creating blobs for unsupported syntax: %s',
  async (source) => {
    const create = vi.fn();
    const OriginalUrl = URL;
    vi.stubGlobal(
      'URL',
      class extends OriginalUrl {
        static createObjectURL = create;
      },
    );
    const hooks = createModuleHooks(root, { read: async () => encode(source) });
    await expect(prepareNativeModuleGraph(`${root}a.js`, hooks, resolve)).rejects.toThrow(
      'require authenticated rewriting',
    );
    expect(create).not.toHaveBeenCalled();
  },
);

it('verifies caller-supplied integrity before producing a blob', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const hooks = createModuleHooks(root, { read: async () => encode('export const x = 1;') });
  await expect(
    prepareNativeModuleGraph(`${root}a.js`, hooks, resolve, {
      [`${root}a.js`]: 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    }),
  ).rejects.toThrow('integrity mismatch');
});

it('bounds distinct dependency scheduling before requesting the entire graph', async () => {
  const source = Array.from({ length: 2048 }, (_, i) => `import './file${i}.js';`).join('\n');
  const read = vi.fn(async () => encode(source));
  await expect(prepareNativeModuleGraph(`${root}a.js`, createModuleHooks(root, { read }), resolve)).rejects.toThrow(
    'too many graph modules',
  );
  expect(read).toHaveBeenCalledTimes(1);
});
