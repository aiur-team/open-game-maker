import { describe, expect, it, vi } from 'vitest';

import { createNetClient } from '../js/player/net.js';

function fixture() {
  const files = new Map<string, string>();
  const net = createNetClient(
    {
      readText: (path) => files.get(path) ?? null,
      writeAtomic: (path, body) => void files.set(path, body),
      remove: (path) => void files.delete(path),
      stat: (path) => (files.has(path) ? { size: files.get(path)!.length } : null),
    },
    '/run',
  );
  return { files, net };
}

describe('Player network protocol', () => {
  it('publishes a resumable request and polls an atomic response', async () => {
    const { files, net } = fixture();
    const response = net.get('https://api.example.com/pak?q=a=b', '/ogm/cache/pak', {
      auth: true,
      apiBase: 'https://api.example.com:443/api/v1',
      resume: true,
      maxtime: 0,
    });
    const id = '/run/net/000000000001';
    expect(files.get(id + '.req')).toBe(
      'op=get\nurl=https://api.example.com/pak?q=a=b\nout=/ogm/cache/pak\nauth=1\napiBase=https://api.example.com\nresume=1\nbody=\nmaxtime=0\n',
    );
    net.poll();
    files.set('/ogm/cache/pak.part', 'some bytes');
    expect(net.progress('/ogm/cache/pak', 20)).toBe(10);
    files.set(id + '.res', 'status=done\nhttp=206\ncurl=0\ncode=\nbytes=20\n');
    net.poll();
    await expect(response).resolves.toEqual({ status: 'done', http: 206, curl: 0, bytes: 20 });
    expect(files.has(id + '.res')).toBe(false);
  });

  it('protects request boundaries and limits authentication to the API origin', async () => {
    const { files, net } = fixture();
    await expect(net.unpak('/ogm/cache/in\nop=post', '/ogm/cache/out')).resolves.toMatchObject({ code: 'io' });
    expect(files.size).toBe(0);
    const response = net.post('https://cdn.example.com/claim', '/run/body.json', '/run/response', {
      auth: true,
      apiBase: 'https://api.example.com/api/v1',
    });
    const id = '/run/net/000000000001';
    expect(files.get(id + '.req')).toContain('\nauth=0\napiBase=\nresume=0\nbody=/run/body.json\n');
    files.set(id + '.res', 'status=error\nhttp=000\ncurl=28\ncode=timeout\nbytes=0\n');
    net.poll();
    await expect(response).resolves.toMatchObject({ status: 'error', http: 0, curl: 28, code: 'timeout' });
  });

  it('finishes a request when the daemon stops producing heartbeats', async () => {
    const { files, net } = fixture();
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const response = net.get('https://api.example.com/pak', '/ogm/cache/pak', { maxtime: 0 });
      now.mockReturnValue(10_001);
      net.poll();
      await expect(response).resolves.toMatchObject({ status: 'error', code: 'io' });
      expect(files.size).toBe(0);
    } finally {
      now.mockRestore();
    }
  });
});
