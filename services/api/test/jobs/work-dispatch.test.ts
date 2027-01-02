import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorkEventLog } from '@ogm/builder';
import { ConfigError } from '@ogm/config';
import { afterEach, expect, it, vi } from 'vitest';

import { createWorkDispatch } from '../../src/jobs/work-dispatch.js';
import { makeDeps } from '../helpers.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function dispatch(mode?: string) {
  if (mode !== undefined) vi.stubEnv('OGM_WORK_RUNNER', mode);
  const deps = makeDeps();
  const fleet = { ensureDaemon: vi.fn(), daemonFor: vi.fn() };
  const issues = { ensureLabel: vi.fn(), addLabels: vi.fn() } as unknown as Parameters<
    typeof createWorkDispatch
  >[2]['issues'];
  const lifecycle = {} as Parameters<typeof createWorkDispatch>[2]['lifecycle'];
  const result = createWorkDispatch(
    deps,
    { OGM_INTAKE_GITHUB_TOKEN: 'fixture' },
    { issues, fleet, lifecycle, log: vi.fn() },
  );
  return { deps, fleet, result };
}

// The switch decides who works app-filed tickets: the label queue by default, aiur only when asked.
it('queues through the work runner by default', () => {
  vi.stubEnv('OGM_WORK_RUNNER', undefined);
  const { deps, fleet, result } = dispatch();
  expect(deps.registry.workRunner).not.toBeNull();
  expect(result.intake.fleet).not.toBe(fleet);
  expect(result.intake.backend).toBe('github');
});

it('keeps aiur dispatch untouched in aiur mode', () => {
  const { deps, fleet, result } = dispatch('aiur');
  expect(deps.registry.workRunner).toBeNull();
  expect(result.intake.fleet).toBe(fleet);
  expect(result.intake.backend).toBe('aiur');
});

it('refuses an unknown mode at startup', () => {
  expect(() => dispatch('labels')).toThrow(ConfigError);
});

// With aiur off (#3427) the label queue still has to file app jobs, or the app accepts work nothing ever picks up.
it('runs intake in github mode even with aiur off, and stops it at shutdown', () => {
  const { result } = dispatch('github');
  const intake = { start: vi.fn(), stop: vi.fn() };
  const stop = result.start(intake, false);
  expect(intake.start).toHaveBeenCalledOnce();
  stop();
  expect(intake.stop).toHaveBeenCalledOnce();
});

it('leaves intake stopped in aiur mode while aiur is off', () => {
  const { result } = dispatch('aiur');
  const intake = { start: vi.fn(), stop: vi.fn() };
  result.start(intake, false)();
  expect(intake.start).not.toHaveBeenCalled();
  result.start(intake, true);
  expect(intake.start).toHaveBeenCalledOnce();
});

it('reads worker stills from the launcher’s folder, when the host names one (#2955)', () => {
  vi.stubEnv('OGM_RUN_LOGS_DIR', '/tmp/ogm-no-such-run-logs');
  expect(dispatch('github').deps.registry.workRunner!.stills).toBeTypeOf('function');
  vi.stubEnv('OGM_RUN_LOGS_DIR', '');
  expect(dispatch('github').deps.registry.workRunner!.stills).toBeUndefined();
});

// Unwired, an edit waits for the launcher's next tick and the turnaround report shows a late start (#3313).
it("wakes the launcher for a queued ticket and records the launcher's start time", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'work-dispatch-'));
  vi.stubEnv('OGM_RUN_LOGS_DIR', dir);
  let labels = ['source:app'];
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(url.includes('/timeline') ? [] : { state: 'open', labels, updated_at: '2026-12-22T00:00:00Z' }),
  );
  const { deps, result } = dispatch('github');
  const runner = deps.registry.workRunner!;
  const ref = { repo: 'owner/game', issue: 12 };

  await runner.start(ref, 'intake-1');
  expect(existsSync(join(dir, 'app-wake'))).toBe(true);
  rmSync(join(dir, 'app-wake'));
  await (await result.intake.aiurForGame('qa-game')).refresh();
  expect(existsSync(join(dir, 'app-wake'))).toBe(true);

  mkdirSync(join(dir, 'og-12'));
  writeFileSync(join(dir, 'og-12/prepare.log'), 'workspace=/w/owner/game/12\n');
  writeFileSync(join(dir, 'og-12/run-20991222T000100Z.jsonl'), '');
  labels = ['source:app', 'agent:in-progress'];
  await runner.read(ref);
  expect(createWorkEventLog(deps.db).list(ref, 'ticket.started')[0]!.detail).toEqual({
    launchedAt: '2099-12-22T00:01:00.000Z',
  });
  expect(await deps.registry.workerActiveAt!(ref)).toEqual(expect.any(String));
  rmSync(dir, { recursive: true });
});
