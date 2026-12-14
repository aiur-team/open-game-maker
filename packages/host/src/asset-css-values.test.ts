import { afterEach, expect, it, vi } from 'vitest';
import { installAssetCssValues } from './asset-css-values.js';

const root = `${location.origin}/`;
const media = `${root}media/title.webp`;
const reply = () => ({
  status: 200,
  headers: { 'x-ogm-asset-content-type': 'image/webp' },
  body: new TextEncoder().encode('pixels').buffer as ArrayBuffer,
});

function stubUrls() {
  let next = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => `blob:${(blob as Blob).size}-${next++}`);
  return vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('brokers build URLs that game code writes into styles, so the frame CSP never sees them', async () => {
  const revoke = stubUrls();
  const request = vi.fn(async () => reply());
  const values = installAssetCssValues(root, { request });
  const panel = document.createElement('div');
  const sheet = document.createElement('style');
  panel.style.setProperty('--title', `url("${media}")`);
  // Set before the element is attached or any observer runs: already rewritten.
  expect(panel.style.getPropertyValue('--title')).toBe('url("blob:0-0")');
  const figure = document.createElement('span');
  Object.assign(figure.style, { backgroundImage: `url("${media}")`, width: '2px' });
  expect(figure.getAttribute('style')).toContain('url("blob:0-0")');
  expect(figure.style.width).toBe('2px');
  document.body.append(panel);
  sheet.textContent = `.a{background-image:url(${media})}`;
  document.head.append(sheet);
  // Before the next rendering step neither may still name the file: a browser would fetch it directly.
  await Promise.resolve();
  expect(panel.getAttribute('style')).not.toContain('title.webp');
  expect(sheet.textContent).not.toContain('title.webp');
  await vi.waitFor(() => expect(panel.style.getPropertyValue('--title')).toBe('url("blob:6-1")'));
  await vi.waitFor(() => expect(sheet.textContent).toBe('.a{background-image:url("blob:6-1")}'));
  expect(request).toHaveBeenCalledExactlyOnceWith('media/title.webp', expect.anything());
  values.dispose();
  expect(revoke).toHaveBeenCalledTimes(2);
  sheet.remove();
});

it('keeps a fragment and the text node a game holds', async () => {
  stubUrls();
  const values = installAssetCssValues(root, { request: async () => reply() });
  const sheet = document.createElement('style');
  const node = document.createTextNode(`.a{filter:url(${media}#blur)}`);
  sheet.append(node);
  document.head.append(sheet);
  await vi.waitFor(() => expect(node.data).toBe('.a{filter:url("blob:6-1#blur")}'));
  expect(sheet.firstChild).toBe(node);
  values.dispose();
  sheet.remove();
});

it('leaves references the transport does not own, and survives a missing file', async () => {
  stubUrls();
  const request = vi.fn(async () => ({ ...reply(), status: 404 }));
  const values = installAssetCssValues(root, { request });
  const panel = document.createElement('div');
  document.body.append(panel);
  panel.setAttribute('style', 'a:url("data:image/png;base64,AA==");b:url(#clip);c:url("https://other.test/x.png")');
  await Promise.resolve();
  expect(panel.getAttribute('style')).toContain('https://other.test/x.png');
  expect(request).not.toHaveBeenCalled();
  panel.setAttribute('style', 'background-image:url("gone.png")');
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(panel.getAttribute('style')).toContain('blob:0-0');
  values.dispose();
});

it('rewrites an upper-case URL(), which CSS also accepts', async () => {
  stubUrls();
  const values = installAssetCssValues(root, { request: async () => reply() });
  const panel = document.createElement('div');
  document.body.append(panel);
  panel.setAttribute('style', `background-image:URL("${media}")`);
  await vi.waitFor(() => expect(panel.getAttribute('style')).toBe('background-image:url("blob:6-1")'));
  values.dispose();
});

it('rejects load and loaded when a font file is missing, so no caller waits forever', async () => {
  stubUrls();
  class Face {
    async load() {
      return this;
    }
  }
  vi.stubGlobal('FontFace', Face);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
  const values = installAssetCssValues(root, { request: async () => ({ ...reply(), status: 404 }) });
  const face = new FontFace('Fredoka', `url("${root}font/gone.ttf")`);
  const loaded = face.loaded;
  await expect(face.load()).rejects.toThrow('unavailable');
  await expect(loaded).rejects.toThrow('unavailable');
  values.dispose();
});

it('loads a FontFace from brokered bytes and adds that face to the document', async () => {
  stubUrls();
  const sources: unknown[] = [];
  class Face {
    constructor(
      readonly family: string,
      readonly source: unknown,
    ) {
      sources.push(source);
    }
    async load() {
      return this;
    }
  }
  const faces = new Set<Face>();
  const fonts = {
    add: (face: Face) => faces.add(face),
    delete: (face: Face) => faces.delete(face),
  };
  vi.stubGlobal('FontFace', Face);
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  const values = installAssetCssValues(root, { request: async () => reply() });
  const face = new FontFace('Fredoka', `url("${root}font/fredoka.ttf")`) as unknown as Face;
  expect(sources[0]).toBe('url("blob:0-0")');
  const real = await face.load();
  expect((real.source as ArrayBuffer).byteLength).toBe(6);
  fonts.add(face);
  expect([...faces]).toEqual([real]);
  faces.clear();
  // Added without a load call: the bytes are still fetched, and the real face takes its place.
  const lazy = new FontFace('Fredoka', `url("${root}font/fredoka.ttf")`) as unknown as Face & { loaded: Promise<Face> };
  fonts.add(lazy);
  const later = await lazy.loaded;
  await vi.waitFor(() => expect([...faces]).toEqual([later]));
  values.dispose();
  expect(globalThis.FontFace).toBe(Face);
});
