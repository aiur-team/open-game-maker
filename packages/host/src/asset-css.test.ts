import { describe, expect, it, vi } from 'vitest';
import { rewriteCssAssets } from './asset-css.js';

const base = 'https://games.example.test/g/build/';
const encode = (value: string) => new TextEncoder().encode(value).buffer;

function harness(files: Record<string, string>) {
  const blobs = new Map<string, Blob>();
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:test-${blobs.size}`;
    blobs.set(url, blob as Blob);
    return url;
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const resolve = vi.fn(async (url: string, kind: 'stylesheet' | 'asset', maximumBytes: number) => {
    if (maximumBytes < 1) throw new Error('invalid budget');
    const value = files[new URL(url).pathname];
    if (value === undefined) throw new Error(`missing ${url}`);
    return { bytes: encode(value), contentType: kind === 'stylesheet' ? 'text/css' : 'image/png' };
  });
  return { blobs, create, revoke, resolve };
}

describe('rewriteCssAssets', () => {
  it('preserves embedded image data without issuing a separate request', async () => {
    const h = harness({ '/g/build/main.css': 'body{background:url(data:image/png;base64,aGVsbG8=)}' });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      expect(result.text).toContain('data:image/png;base64,aGVsbG8=');
      expect(h.resolve).toHaveBeenCalledOnce();
      result.dispose();
    } finally {
      vi.restoreAllMocks();
    }
  });
  it('preserves CSS variables under the frame CSP while still brokering explicit URLs', async () => {
    const h = harness({
      '/g/build/main.css': ':root{--accent:red}p{color:var(--accent);background:url(scene.png)}',
      '/g/build/scene.png': 'pixels',
    });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, {
        scope: base,
        resolve: h.resolve,
        allowDynamicWithCsp: true,
      });
      expect(result.text).toContain('var(--accent)');
      expect(result.text).toContain('url(blob:');
      expect(h.resolve.mock.calls.map(([url]) => url)).toEqual([`${base}main.css`, `${base}scene.png`]);
      result.dispose();
    } finally {
      vi.restoreAllMocks();
    }
  });
  it('rewrites escaped and nested resources and imports while retaining their conditions', async () => {
    const h = harness({
      '/g/build/main.css':
        '@import "sub/child.css" layer(foo) supports(display:grid) screen; a { background: image-set("img\\2e png" 1x, u\\72 l("other.png") 2x) }',
      '/g/build/sub/child.css': 'b { background: url(../third.png) }',
      '/g/build/sub/third.png': 'wrong',
      '/g/build/third.png': 'third',
      '/g/build/img.png': 'image',
      '/g/build/other.png': 'other',
    });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      const css = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(h.blobs.get(result.url)!);
      });
      expect(css).toContain('layer(foo) supports(display:grid) screen');
      expect(css).toContain('image-set("blob:');
      expect(css).toContain('url(blob:');
      expect(h.resolve.mock.calls.map(([url]) => url)).toEqual([
        `${base}main.css`,
        `${base}sub/child.css`,
        `${base}third.png`,
        `${base}img.png`,
        `${base}other.png`,
      ]);
      expect([...h.blobs.values()].some((blob) => blob.type === 'text/css')).toBe(true);
      result.dispose();
      result.dispose();
      expect(h.revoke).toHaveBeenCalledTimes(h.create.mock.calls.length);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('fails closed for cross-origin and dynamic CSS, revoking URLs already made', async () => {
    const h = harness({
      '/g/build/main.css': 'a{background:url(ok.png)} b{background:url(https://evil.test/x)}',
      '/g/build/ok.png': 'ok',
    });
    try {
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow(
        'outside its scope',
      );
      expect(h.revoke).toHaveBeenCalledTimes(1);
      h.resolve.mockImplementationOnce(async () => ({
        bytes: encode('a{background:var(--image)}'),
        contentType: 'text/css',
      }));
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow(
        'dynamic CSS',
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('handles escaped imports and preserves an asset fragment', async () => {
    const h = harness({
      '/g/build/main.css': '@\\69mport u\\72 l("child.css") screen; a{background:url(icon.svg#shape)}',
      '/g/build/child.css': 'b{color:red}',
      '/g/build/icon.svg': '<svg></svg>',
    });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      const css = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(h.blobs.get(result.url)!);
      });
      expect(css).toContain('screen');
      expect(css).toContain('#shape');
      expect(h.resolve.mock.calls.map(([url]) => url)).toEqual([
        `${base}main.css`,
        `${base}child.css`,
        `${base}icon.svg#shape`,
      ]);
      result.dispose();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps fragment-only references local without fetching them', async () => {
    const h = harness({
      '/g/build/main.css': 'a{filter:url(#mask);background:image-set("#badge" 1x,url(icon.svg#shape) 2x)}',
      '/g/build/icon.svg': '<svg></svg>',
    });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      const css = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(h.blobs.get(result.url)!);
      });
      expect(css).toContain('url(#mask)');
      expect(css).toContain('"#badge"');
      expect(h.resolve.mock.calls.map(([url]) => url)).toEqual([`${base}main.css`, `${base}icon.svg#shape`]);
      result.dispose();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps the original cleanup operation if game code replaces the global method', async () => {
    const h = harness({ '/g/build/main.css': 'a{color:red}' });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      const replacement = vi.fn();
      URL.revokeObjectURL = replacement;
      result.dispose();
      expect(h.revoke).toHaveBeenCalledOnce();
      expect(replacement).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('resolves same-origin shared pack stylesheets and assets through the authenticated resolver', async () => {
    const stylesheet = `/a/${'a'.repeat(64)}.css`;
    const font = `/a/${'b'.repeat(64)}.woff2`;
    const h = harness({
      '/g/build/main.css': `@import "${stylesheet}";`,
      [stylesheet]: `@font-face{font-family:Example;src:url(${font}#face)}`,
      [font]: 'font bytes',
    });
    try {
      const result = await rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve });
      expect(h.resolve.mock.calls.map(([url, kind]) => [url, kind])).toEqual([
        [`${base}main.css`, 'stylesheet'],
        [`https://games.example.test${stylesheet}`, 'stylesheet'],
        [`https://games.example.test${font}#face`, 'asset'],
      ]);
      result.dispose();
      expect(h.revoke).toHaveBeenCalledTimes(3);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    `/a/${'a'.repeat(63)}.png`,
    `/a/${'A'.repeat(64)}.png`,
    `/a/${'a'.repeat(64)}.PNG`,
    `/a/${'a'.repeat(64)}.png/extra`,
    `/other/${'a'.repeat(64)}.png`,
    `https://elsewhere.example.test/a/${'a'.repeat(64)}.png`,
    `https://user@games.example.test/a/${'a'.repeat(64)}.png`,
  ])('rejects out-of-scope or malformed shared references: %s', async (reference) => {
    const h = harness({ '/g/build/main.css': `a{background:url("${reference}")}` });
    try {
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow(
        'outside its scope',
      );
      expect(h.resolve).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('passes the remaining byte budget to the resolver and rejects oversized responses', async () => {
    const css = 'a{background:url(asset.png)}';
    const cssSize = encode(css).byteLength;
    const h = harness({ '/g/build/main.css': css, '/g/build/asset.png': '12345' });
    try {
      await expect(
        rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve, maxBytes: cssSize + 4 }),
      ).rejects.toThrow('byte limit');
      expect(h.resolve.mock.calls.map(([, , maximumBytes]) => maximumBytes)).toEqual([cssSize + 4, 4]);
      expect(h.create).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('limits stylesheet bytes before parsing a potentially expanding CSS tree', async () => {
    const h = harness({ '/g/build/main.css': 'a{}'.repeat(50_000) });
    try {
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow(
        'byte limit',
      );
      expect(h.resolve.mock.calls[0]?.[2]).toBe(128 * 1024);
      expect(h.create).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('bounds imports, resources and bytes and rejects recursive imports', async () => {
    const h = harness({ '/g/build/main.css': '@import "child.css";', '/g/build/child.css': '@import "main.css";' });
    try {
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow('cycle');
      await expect(
        rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve, maxDepth: 1 }),
      ).rejects.toThrow('depth');
      await expect(
        rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve, maxResources: 1 }),
      ).rejects.toThrow('resource limit');
      await expect(
        rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve, maxBytes: 1 }),
      ).rejects.toThrow('byte limit');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('rejects malformed CSS and unknown string-based URL functions', async () => {
    const h = harness({ '/g/build/main.css': 'a{background:mystery("url.png")}' });
    try {
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow(
        'Unsupported CSS string function',
      );
      h.resolve.mockImplementationOnce(async () => ({
        bytes: encode('a{background:url("unterminated)'),
        contentType: 'text/css',
      }));
      await expect(rewriteCssAssets(`${base}main.css`, { scope: base, resolve: h.resolve })).rejects.toThrow();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
