import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { renderDaemonFiles } from '../src/index.js';

it('refreshes an old feature bundle before fetching the current release skill', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-hook-current-skill-'));
  mkdirSync(join(dir, '.gm/context'), { recursive: true });
  mkdirSync(join(dir, '.claude/skills/gm-design-loop'), { recursive: true });
  writeFileSync(join(dir, '.gm/context/bundle.json'), JSON.stringify({ kind: 'feature', skillPackVersion: 'old' }));
  writeFileSync(join(dir, '.claude/skills/gm-design-loop/SKILL.md'), 'old design');
  const secret = join(dir, 'hook-secret');
  writeFileSync(secret, 'fixture secret');
  const pack = join(dir, 'pack');
  for (const skill of ['gm-design-loop', 'gm-release-version']) {
    mkdirSync(join(pack, skill), { recursive: true });
    writeFileSync(join(pack, skill, 'SKILL.md'), `current ${skill}`);
  }
  const tgz = execFileSync('tar', ['-czf', '-', '-C', pack, 'gm-design-loop', 'gm-release-version']);
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.url ?? '');
    if (req.url === '/internal/jobs/by-ticket/12/bundle')
      res.end(JSON.stringify({ kind: 'feature', skillPackVersion: 'current' }));
    else if (req.url === '/internal/skills/current.tgz') res.end(tgz);
    else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const child = spawn('bash', ['-c', parse(renderDaemonFiles().hooks).before_run as string], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        OGM_INTERNAL_URL: base,
        OGM_HOOK_SECRET_FILE: secret,
        AIUR_HOOK_TICKET_IDENTIFIER: '12',
      },
    });
    expect(await new Promise<number | null>((resolve) => child.on('close', resolve))).toBe(0);
    expect(seen).toContain('/internal/jobs/by-ticket/12/bundle');
    expect(seen).toContain('/internal/skills/current.tgz');
    expect(readFileSync(join(dir, '.claude/skills/gm-release-version/SKILL.md'), 'utf8')).toBe(
      'current gm-release-version',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
