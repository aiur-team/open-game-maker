import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Browser, BrowserType, LaunchOptions } from 'playwright';
import { expect, it, vi } from 'vitest';

import { launchScoped, pageExceededMemory, scopedBrowserCommand } from '../src/browser-scope.js';

it('builds an isolated 4 GB scope and preserves browser arguments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-scope-test-'));
  try {
    const fake = join(dir, 'systemd-run');
    writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$@"\n');
    chmodSync(fake, 0o700);
    const wrapper = join(dir, 'browser');
    const cgroup = join(dir, 'cgroup');
    writeFileSync(cgroup, '0::/user.slice/run-1.scope\n');
    writeFileSync(wrapper, scopedBrowserCommand("/browser's path", '/tmp/oom marker', undefined, cgroup), {
      mode: 0o700,
    });
    const args = execFileSync(wrapper, ['--some flag', 'value'], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    })
      .trimEnd()
      .split('\n');
    expect(args.slice(0, 9)).toEqual([
      '--user',
      '--scope',
      '--quiet',
      '-p',
      'MemoryMax=4G',
      '-p',
      'MemorySwapMax=0',
      '--',
      '/bin/sh',
    ]);
    expect(args.slice(-4)).toEqual(['/tmp/oom marker', "/browser's path", '--some flag', 'value']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['ogm-agents', 'ogm-games'])('keeps a browser under the %s capture slice', (parent) => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-capture-slice-'));
  try {
    const fake = join(dir, 'systemd-run');
    const cgroup = join(dir, 'cgroup');
    const wrapper = join(dir, 'browser');
    writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
    writeFileSync(wrapper, scopedBrowserCommand('/browser', join(dir, 'oom'), undefined, cgroup), { mode: 0o700 });
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` };

    const captureSlice = `${parent}-capture.slice`;
    const parentPath = `/user.slice/${parent}.slice`;
    writeFileSync(cgroup, `0::${parentPath}/${captureSlice}/run-1.scope\n`);
    const scopedArgs = execFileSync(wrapper, { env, encoding: 'utf8' }).split('\n');
    expect(scopedArgs).toContain(`--slice=${captureSlice}`);
    expect(scopedArgs).toContain('--property=CPUQuota=300%');

    writeFileSync(cgroup, `0::${parentPath}/${captureSlice}-other/run-1.scope\n`);
    const unscopedArgs = execFileSync(wrapper, { env, encoding: 'utf8' }).split('\n');
    expect(unscopedArgs).not.toContain(`--slice=${captureSlice}`);
    expect(unscopedArgs).not.toContain('--property=CPUQuota=300%');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('identifies a memory kill only when the scope recorded one', async () => {
  const browser = {} as Browser;
  let marker = '';
  const type = {
    name: () => 'webkit',
    executablePath: () => '/browser',
    launch: vi.fn(async (options: LaunchOptions) => {
      marker = join(dirname(options.executablePath!), 'oom');
      return browser;
    }),
  } as unknown as BrowserType;
  await launchScoped(type, { headless: true });
  expect(await pageExceededMemory(browser)).toBe(false);
  writeFileSync(marker, '');
  expect(await pageExceededMemory(browser)).toBe(true);
});

it('records cgroup OOM kills but not ordinary browser exits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-scope-events-'));
  try {
    const fake = join(dir, 'systemd-run');
    writeFileSync(fake, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o700 });
    const events = join(dir, 'memory.events');
    writeFileSync(events, 'oom 0\noom_kill 0\n');
    const browser = join(dir, 'fake-browser');
    const marker = join(dir, 'oom');
    const wrapper = join(dir, 'browser-wrapper');
    writeFileSync(browser, '#!/bin/sh\nprintf "%s\\n" "$TEST_EVENTS" > "$TEST_EVENTS_FILE"\nsleep 0.2\n', {
      mode: 0o700,
    });
    writeFileSync(wrapper, scopedBrowserCommand(browser, marker, events), { mode: 0o700 });
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, TEST_EVENTS_FILE: events };
    execFileSync(wrapper, { env: { ...env, TEST_EVENTS: 'oom 0\noom_kill 0' } });
    expect(existsSync(marker)).toBe(false);
    execFileSync(wrapper, { env: { ...env, TEST_EVENTS: 'oom 1\noom_kill 1' } });
    expect(existsSync(marker)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('falls back only when the scope fails before starting the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-scope-fallback-'));
  try {
    const systemd = join(dir, 'systemd-run');
    const browser = join(dir, 'fake-browser');
    const calls = join(dir, 'calls');
    const wrapper = join(dir, 'wrapper');
    writeFileSync(browser, '#!/bin/sh\nprintf "run\\n" >> "$CALLS"\nexit "$BROWSER_EXIT"\n', { mode: 0o700 });
    writeFileSync(wrapper, scopedBrowserCommand(browser, join(dir, 'oom')), { mode: 0o700 });
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, CALLS: calls, BROWSER_EXIT: '0' };
    writeFileSync(systemd, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    execFileSync(wrapper, { env });
    expect(readFileSync(calls, 'utf8')).toBe('run\n');

    writeFileSync(systemd, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n', {
      mode: 0o700,
    });
    expect(() => execFileSync(wrapper, { env: { ...env, BROWSER_EXIT: '7' } })).toThrow();
    expect(readFileSync(calls, 'utf8')).toBe('run\nrun\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['with', 'without'])('starts the browser %s a scope so that a crash saves no core dump', (scope) => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-scope-core-'));
  try {
    const run = scope === 'with' ? 'while [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"' : 'exit 1';
    writeFileSync(join(dir, 'systemd-run'), `#!/bin/sh\n${run}\n`, { mode: 0o700 });
    const browser = join(dir, 'fake-browser');
    const wrapper = join(dir, 'wrapper');
    writeFileSync(browser, '#!/bin/sh\nulimit -S -c\nulimit -H -c\n', { mode: 0o700 });
    writeFileSync(wrapper, scopedBrowserCommand(browser, join(dir, 'oom')), { mode: 0o700 });
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` };
    // The caller allows dumps, as GitHub's runner does.
    const allowed = ['-c', 'ulimit -S -c "$(ulimit -H -c)"; exec "$0"', wrapper];
    expect(execFileSync('/bin/sh', allowed, { env, encoding: 'utf8' })).toBe('0\n0\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
