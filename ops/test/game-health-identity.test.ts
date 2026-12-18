// Game health reads the deployment identity again after each browser run, which blocks the process for minutes
// (spawnSync). The servers close their idle keep-alive sockets meanwhile, and the stale pooled socket failed the next
// read with "other side closed", so every game read "check incomplete: TypeError" (#3430).
import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { healthIdentity } from '../bin/game-health-state.ts';

const servers = `
const http = require('node:http');
const sha = 'a'.repeat(40);
const bodies = [{ sha }, { service: 'games-host', version: sha }, { service: 'api', version: sha }];
const ports = [];
let ready = 0;
for (const body of bodies) {
  const server = http.createServer((req, res) => res.end(JSON.stringify(body)));
  server.listen(0, '127.0.0.1', () => {
    ports.push([bodies.indexOf(body), server.address().port]);
    if (++ready === bodies.length) console.log(JSON.stringify(ports.sort().map(([, port]) => port)));
  });
}`;

test('the identity read survives a blocking browser run', async () => {
  const child = spawn(process.execPath, ['-e', servers], { stdio: ['ignore', 'pipe', 'inherit'] });
  const dir = mkdtempSync(join(tmpdir(), 'health-identity-'));
  try {
    const [app, games, api] = await new Promise<number[]>((resolve) =>
      child.stdout.once('data', (data) => resolve(JSON.parse(String(data)))),
    );
    // eslint-disable-next-line no-restricted-properties
    Object.assign(process.env, {
      OGM_ENV_DIR: dir,
      OGM_QA_APP_ORIGIN: `http://127.0.0.1:${app}`,
      OGM_GAMES_PORT: String(games),
      OGM_API_PORT: String(api),
    });
    const first = await healthIdentity();
    // A browser run, past the servers' default 5 s keep-alive: nothing runs here while the idle sockets close.
    spawnSync('sleep', ['6']);
    assert.equal(await healthIdentity(), first);
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
