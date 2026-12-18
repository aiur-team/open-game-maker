import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const dirs: string[] = [];
const pendingTickets = [
  'a play-only guest can ready and start a published room from a shell invite',
  'Summary groups wanted and unwanted choices on the dark canvas',
];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

it('runs quarantine separately without masking failures in the blocking suite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-browser-quarantine-'));
  dirs.push(dir);
  const calls = join(dir, 'calls');
  const summary = join(dir, 'summary');
  writeFileSync(
    join(dir, 'pnpm'),
    '#!/bin/sh\nprintf "%s\\n" "$*" >> "$TEST_CALLS"\ncase "$*" in *--grep-invert*) exit "$BLOCKING_STATUS";; *) exit "$QUARANTINE_STATUS";; esac\n',
    { mode: 0o755 },
  );
  // The subprocess inherits the test runner environment and replaces only the fake executable path.
  // eslint-disable-next-line no-restricted-properties
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TEST_CALLS: calls, GITHUB_STEP_SUMMARY: summary };
  const runner = join(process.cwd(), 'e2e/support/run-browser-tests.mjs');
  execFileSync(process.execPath, [runner], { env: { ...env, BLOCKING_STATUS: '0', QUARANTINE_STATUS: '1' } });
  const report = readFileSync(summary, 'utf8');
  expect(report).toContain('failed (exit 1)');
  for (const issue of [3076, 3077, 3081, 3351, 3352, 3383]) expect(report).toContain(`#${issue}`);
  for (const title of pendingTickets) expect(report).toContain(`- desktop: ${title} (flake ticket pending)`);
  const [blockingCall, quarantineCall] = readFileSync(calls, 'utf8').trim().split('\n');
  const pattern = blockingCall!.split('--grep-invert ')[1]!;
  expect(quarantineCall).toContain(
    `--grep ${pattern} --pass-with-no-tests --global-timeout 300000 --output quarantine/test-results`,
  );

  const expected = [
    'desktop: admin.spec.ts: persists confirmed admin changes, retries failures, and refetches their views',
    'desktop: asset-scope.spec.ts: artist cards still share a row above the compact breakpoint',
    'desktop: app-switch-pause.spec.ts: a tab reloaded in the background comes back paused where the player left it',
    'desktop: multiplayer-pause.spec.ts: two SDK clients stop and resume on the same per-seat tick',
    'phone: admin.spec.ts: walks Settings, Admin and Users across portrait and landscape',
  ].sort();
  for (const [spec, issue] of [
    ['app-switch-pause', 3351],
    ['multiplayer-pause', 3352],
  ] as const) {
    const entry = expected.find((item) => item.includes(`: ${spec}.spec.ts: `));
    expect(entry).toBeDefined();
    expect(report).toContain(`- ${entry!.replace(/: [^:]+\.spec\.ts:/, ':')} ([#${issue}](`);
  }
  const list = (filter: string, shard = '') => {
    const output = execFileSync(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        '--list',
        '--pass-with-no-tests',
        'e2e/admin.spec.ts',
        'e2e/app-switch-pause.spec.ts',
        'e2e/asset-scope.spec.ts',
        'e2e/chat-bar.spec.ts',
        'e2e/handheld-app.spec.ts',
        'e2e/multiplayer-pause.spec.ts',
        'e2e/ui-library.spec.ts',
        filter,
        pattern,
      ],
      // eslint-disable-next-line no-restricted-properties
      { encoding: 'utf8', env: { ...process.env, OGM_WEB_E2E_SHARD: shard } },
    );
    return output
      .split('\n')
      .filter((line) => /^\s*\[(desktop|phone)\] › /.test(line))
      .map((line) => line.replace(/^\s*\[(desktop|phone)\] › ([^:]+):\d+:\d+ › /, '$1: $2: '));
  };
  expect(list('--grep').sort()).toEqual(expected);
  expect([...list('--grep', '1/2'), ...list('--grep', '2/2')].sort()).toEqual(expected);
  const blockingTests = list('--grep-invert');
  expect([...list('--grep-invert', '1/2'), ...list('--grep-invert', '2/2')].sort()).toEqual(blockingTests.sort());
  for (const entry of [
    'phone: admin.spec.ts: keeps the menu orb clear of the admin title on a phone',
    'phone: chat-bar.spec.ts: dictates a message and speaks the Executor reply to a pointed live voice turn',
    'desktop: handheld-app.spec.ts: sign-in keyboard works with keyboard and gamepad at 640',
    'desktop: handheld-app.spec.ts: sign-in keyboard works with keyboard and gamepad at 752',
    'desktop: ui-library.spec.ts: opens a collection from its deep link for an admin',
    'desktop: ui-library.spec.ts: uses the shared rim on tinted cards as well as ordinary cards',
  ])
    expect(blockingTests).toContain(entry);
  for (const entry of expected) {
    expect(blockingTests).not.toContain(entry);
    expect(blockingTests).toContain(
      entry.replace(/^(desktop|phone):/, (project) => (project === 'desktop:' ? 'phone:' : 'desktop:')),
    );
  }
  const failure = spawnSync(process.execPath, [runner], {
    env: { ...env, BLOCKING_STATUS: '3', QUARANTINE_STATUS: '0', GITHUB_STEP_SUMMARY: dir },
  });
  expect(failure.status).toBe(3);
  expect(failure.stderr.toString()).toContain('Could not write quarantine summary');
  const success = spawnSync(process.execPath, [runner], {
    env: { ...env, BLOCKING_STATUS: '0', QUARANTINE_STATUS: '0', GITHUB_STEP_SUMMARY: dir },
  });
  expect(success.status).toBe(0);
  for (const project of ['desktop', 'phone'])
    expect(report).toContain(
      `- ${project}: resumes three games-list glows after closing a spotlight, restoring motion, and reloading ([#3383](`,
    );
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(manifest.scripts['test:browser']).toContain('node e2e/support/run-browser-tests.mjs');
}, 120_000);
