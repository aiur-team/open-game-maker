import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { describe, expect, it, vi } from 'vitest';

import { createCommitApp } from '../src/server.js';
import { contextWith, fakeRequest } from './helpers.js';

const helper = fileURLToPath(new URL('../../../ops/bin/ogm-game-repair', import.meta.url));

describe('game repair delivery', () => {
  it('creates one issue for concurrent failures and reopens it after a later failure', async () => {
    const token = 'test-commit-token-'.repeat(3);
    const envDir = mkdtempSync(join(tmpdir(), 'ogm-game-repair-'));
    let admitCreate!: () => void;
    const overlappingRequests = new Promise<void>((resolve) => {
      admitCreate = resolve;
    });
    type Issue = { number: number; title: unknown; body: unknown; state: string; user: { login: string } };
    const issues: Issue[] = [];
    const { request, calls } = fakeRequest(async ({ route, parameters }) => {
      if (route === 'GET /repos/{owner}/{repo}/labels/{name}') return {};
      if (route === 'GET /repos/{owner}/{repo}/issues') {
        expect(parameters).toMatchObject({ repo: 'instance', state: 'all', creator: 'ogm-app[bot]' });
        // The GitHub App must ignore a copied marker on a separate reporter's issue.
        const first = issues[0];
        return first ? [{ ...first, number: 999, user: { login: 'reporter' } }, ...issues] : issues;
      }
      if (route === 'POST /repos/{owner}/{repo}/issues') {
        await overlappingRequests;
        expect(parameters.labels).toEqual(['bug', 'needs-triage', 'game:castle-game']);
        const issue = {
          number: 42,
          title: parameters.title,
          body: parameters.body,
          state: 'open',
          user: { login: 'ogm-app[bot]' },
        };
        issues.push(issue);
        return issue;
      }
      if (route === 'PATCH /repos/{owner}/{repo}/issues/{issue_number}') {
        expect(parameters.issue_number).toBe(42);
        Object.assign(issues[0]!, { body: parameters.body, title: parameters.title, state: parameters.state });
        return issues[0];
      }
      throw new Error(`unexpected GitHub operation ${route}`);
    });
    const operations = contextWith(request);
    const app = createCommitApp({
      serviceToken: token,
      operations,
      repos: operations.repos,
      audit: { append: async () => {} },
    });
    let arrivals = 0;
    const server = serve({
      fetch: (req, env) => {
        if (++arrivals === 2) admitCreate();
        return app.fetch(req, env);
      },
      hostname: '127.0.0.1',
      port: 0,
    });
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing server address');
      writeFileSync(
        join(envDir, 'api.env'),
        `OGM_COMMIT_INTERNAL_URL=http://127.0.0.1:${address.port}\nOGM_COMMIT_SERVICE_TOKEN=${token}\n`,
        { mode: 0o600 },
      );
      vi.stubEnv('OGM_ENV_DIR', envDir);
      const run = (build: string, phase: string) =>
        new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
          const child = spawn(helper, ['g_castle', 'castle-game', build, phase]);
          let stdout = '',
            stderr = '';
          child.stdout.on('data', (data: Buffer) => {
            stdout += data.toString();
          });
          child.stderr.on('data', (data: Buffer) => {
            stderr += data.toString();
          });
          child.on('error', reject);
          child.on('close', (code) => resolve({ code, stdout, stderr }));
        });
      const delivered = { code: 0, stdout: 'Game repair ticket issue:42\n', stderr: '' };
      expect(await Promise.all([run('build_first', 'candidate'), run('build_first', 'candidate')])).toEqual([
        delivered,
        delivered,
      ]);
      expect(issues).toHaveLength(1);
      expect(issues[0]?.body).toContain('`build_first`. The candidate failed before promotion.');
      expect(calls.filter(({ route }) => route.startsWith('PATCH '))).toHaveLength(0);
      issues[0]!.state = 'closed';
      issues[0]!.body = `${issues[0]!.body}\n\nOperator notes.`;
      expect(await run('build_second', 'live')).toEqual(delivered);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        state: 'open',
        body: expect.stringContaining('`build_second`. The live build failed after promotion.'),
      });
      expect(issues[0]?.body).toContain('Operator notes.');
      expect(calls.filter(({ route }) => route.startsWith('PATCH '))).toHaveLength(1);
      expect(await run('build_third', 'promotion')).toEqual(delivered);
      expect(issues).toHaveLength(1);
      expect(issues[0]?.body).toContain('refused promotion for build `build_third`');
      expect(issues[0]?.body).toContain('Operator notes.');
      expect(await run('missing-build', 'unavailable')).toEqual(delivered);
      expect(issues).toMatchObject([{ body: expect.stringContaining('no usable published build') }]);
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(envDir, { recursive: true, force: true });
    }
  });
});
