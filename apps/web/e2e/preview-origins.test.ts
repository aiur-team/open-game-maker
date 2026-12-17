// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { isBareHttpsOrigin } from '../tools/preview-server.mjs';

const server = fileURLToPath(new URL('../tools/preview-server.mjs', import.meta.url));

describe('preview server origins', () => {
  // The tailnet origin and the Access-gated tunnel origin (#3315) are both bare https origins.
  it('accepts the tunnel origin beside the tailnet one and refuses anything else', () => {
    expect(['https://preview.example.test:8444', 'https://preview.example.test'].every(isBareHttpsOrigin)).toBe(true);
    for (const bad of ['http://preview.example.test', 'https://preview.example.test/', 'https://p.example.test/app'])
      expect(isBareHttpsOrigin(bad)).toBe(false);
  });

  it('refuses to start when any configured origin is not a bare https origin', () => {
    const args = ['--dir', '/nonexistent', '--port', '0', '--api', 'http://127.0.0.1:1'];
    const result = spawnSync(
      process.execPath,
      [server, ...args, '--origin', 'https://preview.example.test:8444', '--origin', 'https://preview.example.test/'],
      { encoding: 'utf8', timeout: 10_000 },
    );
    expect(result.status).toBe(64);
    expect(result.stderr).toContain('--origin <https origin>...');
  });
});
