import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { createArtifactProof } from '../src/artifact-proof.js';
import { frameFiles } from '../src/frame-files.js';
import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';

const blob = `${'a'.repeat(64)}.png`;
const build = {
  'index.html': `<!doctype html><title>g</title><link href="/g/demo/b1/assets/a.css" rel="stylesheet"><script src="/a/${blob}"></script>`,
  'assets/a.css': `a { background: url(/g/demo/b1/a/${blob}) }`,
  'assets/a.js': `import '/g/demo/b1/assets/b.js'; const at = '/a/${blob}';`,
  'assets/b.js': 'export default 1;',
  'assets/data.json': `{"at":"/g/demo/b1/a/${blob}"}`,
  'icon.svg': `<svg><image href="/a/${blob}"/></svg>`,
};

// Publish puts these files on the CDN, where nothing rewrites them later. If serveGame starts to serve a frame
// something else, this fails until frameFiles says the same (#3324).
it('names, byte for byte, what this host serves a frame instead of the files of its build', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-frame-files-'));
  try {
    const directory = join(root, 'demo', 'b1');
    for (const [path, text] of Object.entries(build)) {
      await mkdir(dirname(join(directory, path)), { recursive: true });
      await writeFile(join(directory, path), text);
    }
    await markComplete(directory);
    const app = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: '',
      artifactProofSecret: 'test-secret',
    });
    const texts = new Map(Object.entries(build).map(([path, text]) => [path, Buffer.from(text)]));
    const files = new Map(frameFiles('demo', 'b1', texts).map((file) => [file.path, file]));
    const asked = [...texts.keys(), 'index.html?frameObserver=2', 'index.html?frameObserver=2&entryAudio=hold'];
    const host = [...files.keys()].filter((path) => path.startsWith('__ogm_'));
    expect(host).toHaveLength(4);
    for (const path of [...asked, ...host]) {
      const url = `/h/demo/b1/${path}`;
      const response = await app.request(url, {
        headers: { 'x-ogm-artifact-proof': createArtifactProof('test-secret', 'GET', url) },
      });
      const file = files.get(path);
      expect([path, response.status, await response.text()]).toEqual([
        path,
        200,
        (file?.bytes ?? texts.get(path))!.toString(),
      ]);
      expect([path, response.headers.get('x-ogm-transformed-integrity')]).toEqual([
        path,
        file?.integrity ?? 'identity',
      ]);
    }
    // Every injected script is one of the files.
    const entry = files.get('index.html?frameObserver=2&entryAudio=hold')!.bytes.toString();
    expect([...entry.matchAll(/src="\.\/(__ogm_[^"]+)"/gu)].map(([, name]) => name).sort()).toEqual(host.sort());
    expect(files.has('assets/b.js')).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
