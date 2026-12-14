import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createArtifactProof } from '../src/artifact-proof.js';
import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';

const hash = (algorithm: 'sha256' | 'sha384' | 'sha512', source: string) =>
  `${algorithm}-${createHash(algorithm).update(source).digest('base64')}`;

it.each(['game.js', 'game.css'])('binds the original and rewritten %s bytes to trusted metadata', async (name) => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-transformed-sri-'));
  try {
    const directory = join(root, 'demo', 'build');
    await mkdir(directory, { recursive: true });
    const original = name.endsWith('.css')
      ? `a { background: url('/a/${'a'.repeat(64)}.png') }`
      : `const path = '/a/${'a'.repeat(64)}.png';`;
    await writeFile(join(directory, name), original);
    await markComplete(directory);
    const app = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: '',
      artifactProofSecret: 'test-secret',
    });
    const path = `/h/demo/build/${name}`;
    const response = await app.request(path, {
      headers: { 'x-ogm-artifact-proof': createArtifactProof('test-secret', 'GET', path) },
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toBe(original);
    expect(response.headers.get('x-ogm-transformed-integrity')).toBe(
      `${hash('sha256', original)} ${hash('sha384', original)} ${hash('sha512', original)};${hash('sha256', text)}`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('marks an unchanged file as identity and records injected HTML against its original bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-html-sri-'));
  try {
    const directory = join(root, 'demo', 'build');
    await mkdir(directory, { recursive: true });
    const original = '<!doctype html><html><head></head><body>game</body></html>';
    await writeFile(join(directory, 'index.html'), original);
    await writeFile(join(directory, 'plain.js'), 'export default 1;');
    await markComplete(directory);
    const app = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: '',
      artifactProofSecret: 'test-secret',
    });
    const plain = '/h/demo/build/plain.js';
    const plainResponse = await app.request(plain, {
      headers: { 'x-ogm-artifact-proof': createArtifactProof('test-secret', 'GET', plain) },
    });
    expect(plainResponse.headers.get('x-ogm-transformed-integrity')).toBe('identity');
    const path = '/h/demo/build/index.html?frameObserver=2';
    const response = await app.request(path, {
      headers: { 'x-ogm-artifact-proof': createArtifactProof('test-secret', 'GET', path) },
    });
    const text = await response.text();
    expect(text).not.toBe(original);
    expect(response.headers.get('x-ogm-transformed-integrity')).toBe(
      `${hash('sha256', original)} ${hash('sha384', original)} ${hash('sha512', original)};${hash('sha256', text)}`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
