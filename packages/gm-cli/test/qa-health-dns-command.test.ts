import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/health-check.js';

const mocks = vi.hoisted(() => ({ launch: vi.fn(), resolve: vi.fn(), release: vi.fn() }));
vi.mock('../src/qa-health-dns.js', () => ({ healthChromiumDns: mocks.resolve }));
vi.mock('@ogm/gm-verify', () => ({
  pageExceededMemory: async () => false,
  acquireSlot: async () => ({ release: mocks.release }),
  launch: mocks.launch,
}));

it('passes the public DNS rule to Chromium and records the selected address', async () => {
  const root = mkdtempSync(join(tmpdir(), 'health-dns-command-'));
  try {
    writeFileSync(
      join(root, 'api.env'),
      'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
    );
    writeFileSync(
      join(root, 'qa-health-player.env'),
      'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
      { mode: 0o600 },
    );
    mocks.resolve.mockResolvedValue({
      args: ['--host-resolver-rules=MAP games.example.test 203.0.113.12'],
      mapping: { hostname: 'games.example.test', address: '203.0.113.12' },
    });
    mocks.launch.mockRejectedValue(new Error('test browser stopped'));
    const ctx = {
      cwd: root,
      env: { OGM_ENV_DIR: root },
      config: { verifySoftwareGl: true, runtimeDir: root },
      out: () => {},
      err: () => {},
    } as unknown as GmContext;
    await command.run(ctx, ['g1', 'b1'], { role: 'player', device: 'android', out: 'out' });
    expect(mocks.launch).toHaveBeenCalledWith(true, false, true, [
      '--host-resolver-rules=MAP games.example.test 203.0.113.12',
    ]);
    const report = JSON.parse(readFileSync(join(root, 'out', 'health-check.json'), 'utf8'));
    expect(report.gamesHostMapping).toEqual({ hostname: 'games.example.test', address: '203.0.113.12' });
    expect(mocks.release).toHaveBeenCalled();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
