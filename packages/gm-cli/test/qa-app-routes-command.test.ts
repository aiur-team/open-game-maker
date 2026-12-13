import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/app-routes.js';

async function diagnostic(fileOrigin: string, override?: string) {
  const envDir = mkdtempSync(join(tmpdir(), 'qa-app-routes-'));
  const errors: string[] = [];
  try {
    writeFileSync(join(envDir, 'api.env'), `OGM_APP_ORIGIN=${fileOrigin}\n`);
    writeFileSync(join(envDir, 'qa.env'), '');
    const ctx: GmContext = {
      cwd: envDir,
      assetsRoot: null,
      skillsDir: null,
      config: { verifySoftwareGl: true, verifyQueue: true },
      json: false,
      limit: 10,
      fields: null,
      out() {},
      err(line) {
        errors.push(line);
      },
      emit() {},
      blobRoot: null,
      blocklistFile: null,
      env: { OGM_ENV_DIR: envDir, OGM_APP_ORIGIN: override },
    };
    await command.run(ctx, [], {});
    return errors.join('\n');
  } finally {
    rmSync(envDir, { recursive: true, force: true });
  }
}

describe('qa app-routes origin', () => {
  it('uses the same environment override as the QA sign-in hook', async () => {
    expect(await diagnostic('not-an-origin', 'https://app.example.test')).toContain('missing QA game or session');
    expect(await diagnostic('https://app.example.test', 'not-an-origin')).toContain('must be an HTTP(S) origin');
  });

  it('falls back to api.env when the override is absent or empty', async () => {
    expect(await diagnostic('https://app.example.test')).toContain('missing QA game or session');
    expect(await diagnostic('https://app.example.test', '')).toContain('missing QA game or session');
  });
});
