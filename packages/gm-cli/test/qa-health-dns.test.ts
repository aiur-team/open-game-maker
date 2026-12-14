import { describe, expect, it, vi } from 'vitest';
import { healthChromiumDns, resolvePublicHost } from '../src/qa-health-dns.js';

describe('Android health-check DNS', () => {
  it('maps only the configured games hostname to a public DNS answer', async () => {
    const resolve = vi.fn().mockResolvedValue(['100.80.0.1', '203.0.113.12']);
    expect(await healthChromiumDns('https://games.example.test:10000', resolve)).toEqual({
      args: ['--host-resolver-rules=MAP games.example.test 203.0.113.12'],
      mapping: { hostname: 'games.example.test', address: '203.0.113.12' },
    });
    expect(resolve).toHaveBeenCalledWith('games.example.test');
  });

  it('fails rather than silently testing a private address', async () => {
    await expect(healthChromiumDns('https://games.example.test', async () => ['100.80.0.1'])).rejects.toThrow(
      'no public IPv4 DNS answer',
    );
    await expect(healthChromiumDns('https://100.80.0.1')).rejects.toThrow('not a public IPv4');
  });

  it('leaves local fixtures alone', async () => {
    const resolve = vi.fn();
    expect(await healthChromiumDns('http://127.0.0.1:43170', resolve)).toEqual({ args: [] });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('cancels a stalled resolver so it cannot keep the check alive', async () => {
    vi.useFakeTimers();
    try {
      let rejectLookup: (error: Error) => void = () => {};
      const resolver = {
        resolve4: vi.fn(
          () =>
            new Promise<string[]>((_, reject) => {
              rejectLookup = reject;
            }),
        ),
        cancel: vi.fn(() => rejectLookup(new Error('cancelled'))),
      };
      const result = resolvePublicHost('games.example.test', resolver, 100);
      const rejection = expect(result).rejects.toThrow('cancelled');
      await vi.advanceTimersByTimeAsync(100);
      await rejection;
      expect(resolver.cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
