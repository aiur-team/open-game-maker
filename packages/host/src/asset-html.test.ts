import { afterEach, expect, it, vi } from 'vitest';
import { installAssetHtml } from './asset-html.js';
import { installAssetImages } from './asset-image.js';

afterEach(() => vi.restoreAllMocks());

it('keeps dynamic markup synchronous while brokering parser-created images and CSS', async () => {
  const request = vi.fn().mockResolvedValue({
    status: 200,
    headers: { 'x-ogm-asset-content-type': 'image/png' },
    body: new TextEncoder().encode('pixels').buffer,
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:image');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const images = installAssetImages('https://games.example/g/game/build/', 'game', 'build', { request });
  const disposeStyle = vi.fn();
  const rewrite = vi.fn(async () => ({ text: 'background:url(blob:style)', dispose: disposeStyle }));
  const html = installAssetHtml(rewrite);
  try {
    const panel = document.createElement('div');
    panel.innerHTML =
      '<button id="next">Next</button><img src="button.png"><div style="background:url(button.png)"></div>';
    expect(panel.querySelector('#next')).not.toBeNull();
    expect(panel.querySelector('img')?.getAttribute('src')).toBeNull();
    expect(panel.querySelector('div')?.getAttribute('style')).not.toContain('button.png');
    expect(request).toHaveBeenCalledWith('button.png', expect.anything());
    await vi.waitFor(() => expect(panel.querySelector('img')?.getAttribute('src')).toBe('blob:image'));
    await vi.waitFor(() => expect(panel.querySelector('div')?.getAttribute('style')).toContain('blob:style'));
    expect(rewrite).toHaveBeenCalledWith('background:url(button.png)', true);
  } finally {
    html.dispose();
    images.dispose();
  }
  expect(disposeStyle).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('blob:image');
});

it('preserves resource-free declarations and immediate independent style updates', async () => {
  let finish!: (value: { text: string; dispose(): void }) => void;
  const rewrite = vi.fn(() => new Promise<{ text: string; dispose(): void }>((resolve) => (finish = resolve)));
  const html = installAssetHtml(rewrite);
  try {
    const panel = document.createElement('div');
    panel.innerHTML =
      '<div style="image-rendering:pixelated;width:5px;background:url(sprite.png);color:var(--accent)"></div>';
    const item = panel.firstElementChild as HTMLElement;
    expect(item.style.width).toBe('5px');
    expect(item.style.imageRendering).toBe('pixelated');
    item.style.top = '1px';
    finish({
      text: 'image-rendering:pixelated;width:5px;background:url(blob:art);color:var(--accent)',
      dispose: vi.fn(),
    });
    await vi.waitFor(() => expect(item.style.background).toContain('blob:art'));
    expect(item.style.width).toBe('5px');
    expect(item.style.top).toBe('1px');
    const count = rewrite.mock.calls.length;
    panel.innerHTML = '<div style="image-rendering:pixelated;width:7px"></div>';
    expect((panel.firstElementChild as HTMLElement).style.width).toBe('7px');
    expect(rewrite).toHaveBeenCalledTimes(count);
  } finally {
    html.dispose();
  }
});

it('honors explicit style clears while an inline asset is being rewritten', async () => {
  let finish!: (result: { text: string; dispose(): void }) => void;
  const rewrite = vi.fn(() => new Promise<{ text: string; dispose(): void }>((resolve) => (finish = resolve)));
  const adapter = installAssetHtml(rewrite);
  try {
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="background:url(sprite.png)"></div>';
    const item = panel.firstElementChild as HTMLElement;
    item.style.background = '';
    finish({ text: 'background:url(blob:art)', dispose: vi.fn() });
    await Promise.resolve();
    expect(item.style.background).toBe('');
  } finally {
    adapter.dispose();
  }
});

it('preserves unchanged shorthand components when one pending style property changes', async () => {
  let finish!: (result: { text: string; dispose(): void }) => void;
  const adapter = installAssetHtml(() => new Promise((resolve) => (finish = resolve)));
  try {
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="background:center no-repeat url(sprite.png)"></div>';
    const item = panel.firstElementChild as HTMLElement;
    item.style.backgroundImage = 'none';
    finish({ text: 'background:center no-repeat url(blob:art)', dispose: vi.fn() });
    await Promise.resolve();
    expect(item.style.backgroundImage).toBe('none');
    expect(item.style.backgroundPosition).toContain('center');
    expect(item.style.backgroundRepeat).toBe('no-repeat');
  } finally {
    adapter.dispose();
  }
});

it('clears markup on null and resolves images inside templates', async () => {
  const request = vi.fn().mockResolvedValue({
    status: 200,
    headers: { 'x-ogm-asset-content-type': 'image/png' },
    body: new TextEncoder().encode('pixels').buffer,
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:template');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const images = installAssetImages('https://games.example/g/game/build/', 'game', 'build', { request });
  const html = installAssetHtml(vi.fn());
  try {
    const panel = document.createElement('div');
    panel.innerHTML = '<b>old</b>';
    panel.innerHTML = null as unknown as string;
    expect(panel.innerHTML).toBe('');
    const template = document.createElement('template');
    template.innerHTML = '<img src="scene.png">';
    await vi.waitFor(() => expect(template.content.querySelector('img')?.getAttribute('src')).toBe('blob:template'));
    expect(request).toHaveBeenCalledWith('scene.png', expect.anything());
  } finally {
    html.dispose();
    images.dispose();
  }
});

it('binds images cloned from a template while the original request is still pending', async () => {
  const pending: ((result: { status: number; headers: Record<string, string>; body: ArrayBuffer }) => void)[] = [];
  const request = vi.fn(
    () =>
      new Promise<{ status: number; headers: Record<string, string>; body: ArrayBuffer }>((resolve) =>
        pending.push(resolve),
      ),
  );
  let count = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:clone-${count++}`);
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const images = installAssetImages('https://games.example/g/game/build/', 'game', 'build', { request });
  const html = installAssetHtml(vi.fn());
  try {
    const template = document.createElement('template');
    template.innerHTML = '<img src="scene.png">';
    const clone = template.content.cloneNode(true) as DocumentFragment;
    const image = clone.querySelector('img')!;
    expect(request).toHaveBeenCalledTimes(2);
    for (const resolve of pending)
      resolve({
        status: 200,
        headers: { 'x-ogm-asset-content-type': 'image/png' },
        body: new TextEncoder().encode('pixels').buffer,
      });
    await vi.waitFor(() => expect(image.getAttribute('src')).toMatch(/^blob:clone-/u));
    const cloneUrl = image.getAttribute('src');
    template.content.querySelector('img')!.removeAttribute('src');
    expect(revoke).not.toHaveBeenCalledWith(cloneUrl);
  } finally {
    html.dispose();
    images.dispose();
  }
});

it('rebinds pending images and styles when a template is imported', async () => {
  const imageRequests: ((result: { status: number; headers: Record<string, string>; body: ArrayBuffer }) => void)[] =
    [];
  const request = vi.fn(
    () =>
      new Promise<{ status: number; headers: Record<string, string>; body: ArrayBuffer }>((resolve) =>
        imageRequests.push(resolve),
      ),
  );
  const styles: ((result: { text: string; dispose(): void }) => void)[] = [];
  const rewrite = vi.fn(() => new Promise<{ text: string; dispose(): void }>((resolve) => styles.push(resolve)));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imported-image');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const images = installAssetImages('https://games.example/g/game/build/', 'game', 'build', { request });
  const html = installAssetHtml(rewrite);
  try {
    const template = document.createElement('template');
    template.innerHTML = '<img src="scene.png"><div style="background:url(scene.png)"></div>';
    const imported = document.importNode(template.content, true);
    expect(imageRequests).toHaveLength(2);
    expect(styles).toHaveLength(2);
    for (const finish of imageRequests)
      finish({
        status: 200,
        headers: { 'x-ogm-asset-content-type': 'image/png' },
        body: new TextEncoder().encode('pixels').buffer,
      });
    for (const finish of styles) finish({ text: 'background:url(blob:imported-style)', dispose: vi.fn() });
    await vi.waitFor(() => expect(imported.querySelector('img')?.getAttribute('src')).toBe('blob:imported-image'));
    await vi.waitFor(() =>
      expect(imported.querySelector('div')?.getAttribute('style')).toContain('blob:imported-style'),
    );
  } finally {
    html.dispose();
    images.dispose();
  }
});

it('binds pending and already loaded styles on template clones', async () => {
  const pending: ((value: { text: string; dispose(): void }) => void)[] = [];
  const releases: ReturnType<typeof vi.fn>[] = [];
  const rewrite = vi.fn(
    () =>
      new Promise<{ text: string; dispose(): void }>((resolve) => {
        pending.push(resolve);
      }),
  );
  const html = installAssetHtml(rewrite);
  try {
    const template = document.createElement('template');
    template.innerHTML = '<div style="background:url(scene.png);background-color:red;width:5px"></div>';
    const early = template.content.cloneNode(true) as DocumentFragment;
    expect(rewrite).toHaveBeenCalledTimes(2);
    for (const finish of pending.splice(0)) {
      const dispose = vi.fn();
      releases.push(dispose);
      finish({ text: 'background:url(blob:scene);background-color:red;width:5px', dispose });
    }
    const original = template.content.querySelector('div')!;
    const first = early.querySelector('div')!;
    await vi.waitFor(() => expect(first.style.background).toContain('blob:scene'));
    expect(first.style.backgroundColor).toBe('red');
    original.style.backgroundColor = 'blue';
    const late = template.content.cloneNode(true) as DocumentFragment;
    const second = late.querySelector('div')!;
    expect(second.style.backgroundColor).toBe('blue');
    expect(rewrite).toHaveBeenCalledTimes(3);
    const dispose = vi.fn();
    releases.push(dispose);
    pending.shift()!({ text: 'background:url(blob:scene);background-color:red;width:5px', dispose });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.style.background).toContain('blob:scene');
    expect(second.style.backgroundColor).toBe('blue');
    for (const release of releases) expect(release).not.toHaveBeenCalled();
  } finally {
    html.dispose();
  }
  for (const release of releases) expect(release).toHaveBeenCalledOnce();
});

it('binds stylesheet assets on cloned templates and restores the clone method', async () => {
  const originalClone = Node.prototype.cloneNode;
  const pending: ((value: { text: string; dispose(): void }) => void)[] = [];
  const rewrite = vi.fn(() => new Promise<{ text: string; dispose(): void }>((resolve) => pending.push(resolve)));
  const html = installAssetHtml(rewrite);
  try {
    const template = document.createElement('template');
    template.innerHTML = '<style>.art{background:url(scene.png)}</style>';
    const clone = template.content.cloneNode(true) as DocumentFragment;
    expect(rewrite).toHaveBeenCalledTimes(2);
    for (const finish of pending) finish({ text: '.art{background:url(blob:scene)}', dispose: vi.fn() });
    await vi.waitFor(() => expect(clone.querySelector('style')?.textContent).toContain('blob:scene'));
    const shallow = template.content.querySelector('style')!.cloneNode(false);
    expect(shallow.textContent).toBe('');
    expect(rewrite).toHaveBeenCalledTimes(2);
  } finally {
    html.dispose();
  }
  expect(Node.prototype.cloneNode).toBe(originalClone);
});

it('keeps pending styles when a node is moved and reused', async () => {
  let finish!: (value: { text: string; dispose(): void }) => void;
  const rewrite = vi.fn(() => new Promise<{ text: string; dispose(): void }>((resolve) => (finish = resolve)));
  const html = installAssetHtml(rewrite);
  const panel = document.createElement('div');
  panel.innerHTML = '<div style="background:url(old.png)"></div>';
  const old = panel.firstElementChild!;
  panel.innerHTML = '<p>replacement</p>';
  const destination = document.createElement('div');
  destination.append(old);
  const dispose = vi.fn();
  finish({ text: 'background:url(blob:old)', dispose });
  await vi.waitFor(() => expect(old.getAttribute('style')).toContain('blob:old'));
  expect(dispose).not.toHaveBeenCalled();
  expect(panel.textContent).toBe('replacement');
  html.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('keeps styles on retained nodes until the frame is disposed', async () => {
  const releases: ReturnType<typeof vi.fn>[] = [];
  const rewrite = vi.fn(async () => {
    const dispose = vi.fn();
    releases.push(dispose);
    return { text: 'background:url(blob:art)', dispose };
  });
  const html = installAssetHtml(rewrite);
  try {
    const panel = document.createElement('div');
    const retained: Element[] = [];
    for (let i = 0; i < 5; i++) {
      panel.innerHTML = '<div style="background:url(art.png)"></div>';
      await vi.waitFor(() => expect((panel.firstElementChild as HTMLElement).style.background).toContain('blob:art'));
      retained.push(panel.firstElementChild!);
    }
    expect(releases).toHaveLength(5);
    expect(retained).toHaveLength(5);
    for (const release of releases) expect(release).not.toHaveBeenCalled();
  } finally {
    html.dispose();
  }
  for (const release of releases) expect(release).toHaveBeenCalledOnce();
});

it('preserves CSS declaration order and later longhand overrides', async () => {
  const rewrite = vi.fn(async () => ({
    text: 'background:url(blob:art);background-color:red',
    dispose: vi.fn(),
  }));
  const html = installAssetHtml(rewrite);
  try {
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="background:url(art.png);background-color:red"></div>';
    const item = panel.firstElementChild as HTMLElement;
    await vi.waitFor(() => expect(item.style.background).toContain('blob:art'));
    expect(item.style.backgroundColor).toBe('red');
  } finally {
    html.dispose();
  }
});

it('handles table fragments in their own parsing context and restores the original setter', () => {
  const before = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const html = installAssetHtml(vi.fn());
  const body = document.createElement('tbody');
  body.innerHTML = '<tr><td>cell</td></tr>';
  expect(body.querySelector('tr > td')?.textContent).toBe('cell');
  html.dispose();
  expect(Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')?.set).toBe(before?.set);
});
