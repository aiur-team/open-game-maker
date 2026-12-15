// @vitest-environment node
import { createHash, webcrypto } from 'node:crypto';
import { MessageChannel } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';
import { createAssetClient } from './asset-client.js';
import { serveAssetPort } from './asset-broker.js';
import { createModuleHooks, verifyIntegrity } from './module-source.js';

const hash = (algorithm: 'sha256' | 'sha384' | 'sha512', source: string) =>
  `${algorithm}-${createHash(algorithm).update(source).digest('base64')}`;

afterEach(() => vi.unstubAllGlobals());

it.each(['classic script', 'module', 'stylesheet'])(
  'verifies original SRI and the transformed %s body across the authenticated port',
  async (kind) => {
    vi.stubGlobal('crypto', webcrypto);
    const original =
      kind === 'stylesheet'
        ? `a{background:url('/a/${'a'.repeat(64)}.png')}`
        : `const path = '/a/${'a'.repeat(64)}.png';`;
    const rewritten =
      kind === 'stylesheet'
        ? `a{background:url('./a/${'a'.repeat(64)}.png')}`
        : `const path = './a/${'a'.repeat(64)}.png';`;
    const metadata = `${hash('sha256', original)} ${hash('sha384', original)} ${hash('sha512', original)};${hash('sha256', rewritten)}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(rewritten, { headers: { 'x-ogm-transformed-integrity': metadata } })),
    );
    const channel = new MessageChannel();
    const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
    const client = createAssetClient(channel.port2 as unknown as MessagePort);
    try {
      const body = await client.read('game.js');
      for (const algorithm of ['sha256', 'sha384', 'sha512'] as const)
        await expect(verifyIntegrity(body, hash(algorithm, original))).resolves.toBeUndefined();
      if (kind === 'module') {
        const hooks = createModuleHooks('https://games.example.test/g/game/build/', client);
        expect(
          (
            await hooks.source('https://games.example.test/g/game/build/game.js', {
              integrity: hash('sha384', original),
            })
          ).source,
        ).toBe(rewritten);
      }
      await expect(verifyIntegrity(body, hash('sha256', 'tampered source'))).rejects.toThrow('integrity mismatch');
      const mutated = new Uint8Array(body);
      mutated[0] = mutated[0]! ^ 1;
      await expect(verifyIntegrity(body, hash('sha256', original))).rejects.toThrow('integrity mismatch');
    } finally {
      client.close();
      stop();
    }
  },
);

it.each(['missing', 'malformed', 'oversized'])('fails closed when authenticated metadata is %s', async (kind) => {
  vi.stubGlobal('crypto', webcrypto);
  const body = 'rewritten';
  const metadata = kind === 'missing' ? undefined : kind === 'malformed' ? 'wrong' : 'x'.repeat(321);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(body, { headers: metadata === undefined ? {} : { 'x-ogm-transformed-integrity': metadata } }),
    ),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    const bytes = await client.read('game.js');
    await expect(verifyIntegrity(bytes, hash('sha256', body))).rejects.toThrow('Invalid transformed integrity');
  } finally {
    client.close();
    stop();
  }
});

it('still verifies ordinary untransformed bytes directly', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const bytes = new TextEncoder().encode('ordinary').buffer;
  await expect(verifyIntegrity(bytes, hash('sha256', 'ordinary'))).resolves.toBeUndefined();
  await expect(verifyIntegrity(bytes, hash('sha256', 'different'))).rejects.toThrow('integrity mismatch');
});
