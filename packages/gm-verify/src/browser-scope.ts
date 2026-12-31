import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Browser, BrowserContext, BrowserContextOptions, BrowserType, LaunchOptions } from 'playwright';

const scopes = new WeakMap<Browser, string[]>();
const launches = new WeakMap<Browser, { type: BrowserType; options: LaunchOptions }>();
const scratch = new Set<string>();
process.once('exit', () => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Keep the small monitor in the scope until it has recorded any kernel OOM kill. */
function monitor(eventsPath?: string): string {
  return `marker=$1
shift
: > "$marker.started"
cgroup=$(awk -F: '$1 == "0" { print $3 }' /proc/self/cgroup)
events=${eventsPath ? quote(eventsPath) : '"/sys/fs/cgroup$cgroup/memory.events"'}
printf '%s' "$events" > "$marker.events"
"$@" &
browser=$!
(
  while kill -0 "$browser" 2>/dev/null; do
    if grep -Eq '^oom [1-9][0-9]*$' "$events" && grep -Eq '^oom_kill [1-9][0-9]*$' "$events"; then : > "$marker"; fi
    sleep 0.1
  done
  if grep -Eq '^oom [1-9][0-9]*$' "$events" && grep -Eq '^oom_kill [1-9][0-9]*$' "$events"; then : > "$marker"; fi
) &
watcher=$!
wait "$browser"
status=$?
wait "$watcher"
exit "$status"`;
}

/**
 * Keep a host-supervised capture in its capped slice when creating a separate browser memory scope.
 *
 * No core dumps: a WebKit page process can crash while the browser closes. A dump handler (systemd-coredump on GitHub's
 * runner) then keeps the dead process, and the browser's output, open until it has saved the dump: up to 30 seconds
 * (#5014). A limit of 0 does not stop a handler; the kernel skips it only at exactly 1 byte.
 */
export function scopedBrowserCommand(
  executable: string,
  marker: string,
  eventsPath?: string,
  cgroupPath = '/proc/self/cgroup',
): string {
  return `#!/bin/sh
prlimit --pid $$ --core=1 2>/dev/null || ulimit -c 0
capture_slice=
cgroup=$(sed -n 's/^0:://p' ${quote(cgroupPath)} 2>/dev/null)
case "$cgroup/" in
  */ogm-agents.slice/ogm-agents-capture.slice/*) capture_slice=ogm-agents-capture.slice ;;
  */ogm-games.slice/ogm-games-capture.slice/*) capture_slice=ogm-games-capture.slice ;;
esac
systemd-run --user --scope --quiet \${capture_slice:+--slice="$capture_slice"} \${capture_slice:+--property=CPUQuota=300%} -p MemoryMax=4G -p MemorySwapMax=0 -- /bin/sh -c ${quote(monitor(eventsPath))} -- ${quote(marker)} ${quote(executable)} "$@"
status=$?
if [ "$status" -ne 0 ] && [ ! -e ${quote(`${marker}.started`)} ]; then
  echo 'warning: browser memory scope unavailable; running without a scope' >&2
  exec ${quote(executable)} "$@"
fi
exit "$status"
`;
}

async function startScoped<T>(
  type: BrowserType,
  options: LaunchOptions,
  start: (executablePath: string) => Promise<T>,
): Promise<{ started: T; marker: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'gm-browser-scope-'));
  scratch.add(dir);
  const wrapper = join(dir, 'browser');
  const marker = join(dir, 'oom');
  const executable = type.executablePath();
  // Playwright normally selects its smaller headless-shell binary for Chromium.
  const headless = executable.replace(
    /\/chromium-([^/]+)\/chrome-linux64\/chrome$/,
    '/chromium_headless_shell-$1/chrome-headless-shell-linux64/chrome-headless-shell',
  );
  const selected =
    type.name() === 'chromium' && options.headless !== false && existsSync(headless) ? headless : executable;
  writeFileSync(wrapper, scopedBrowserCommand(selected, marker), { mode: 0o700 });
  try {
    return { started: await start(wrapper), marker };
  } catch (error) {
    let exceeded = false;
    try {
      readFileSync(marker);
      exceeded = true;
    } catch {
      // A failed launch without an OOM marker is a host or browser launch error.
    }
    rmSync(dir, { recursive: true, force: true });
    scratch.delete(dir);
    if (exceeded) throw new Error('page exceeded 4 GB', { cause: error });
    throw error;
  }
}

export async function launchScoped(type: BrowserType, options: LaunchOptions): Promise<Browser> {
  const { started: browser, marker } = await startScoped(type, options, (executablePath) =>
    type.launch({ ...options, executablePath }),
  );
  scopes.set(browser, [marker]);
  launches.set(browser, { type, options });
  return browser;
}

/** A second browser like `browser` with an on-disk profile. Its memory scope counts as `browser`'s own. */
export async function launchScopedProfile(
  browser: Browser,
  profile: string,
  context: BrowserContextOptions,
  extraArgs: readonly string[],
): Promise<BrowserContext> {
  const launched = launches.get(browser);
  if (!launched) throw new Error('the browser was not started by launchScoped');
  const { type, options } = launched;
  const { started, marker } = await startScoped(type, options, (executablePath) =>
    type.launchPersistentContext(profile, {
      ...options,
      ...context,
      args: [...(options.args ?? []), ...extraArgs],
      executablePath,
    }),
  );
  scopes.get(browser)!.push(marker);
  return started;
}

/** A scope OOM is a game failure; an unrelated browser crash must not be labelled as one. */
export async function pageExceededMemory(browser: Browser): Promise<boolean> {
  return (scopes.get(browser) ?? []).some(scopeExceeded);
}

function scopeExceeded(marker: string): boolean {
  try {
    readFileSync(marker);
    return true;
  } catch {
    try {
      const events = readFileSync(readFileSync(`${marker}.events`, 'utf8'), 'utf8');
      return /^oom [1-9][0-9]*$/m.test(events) && /^oom_kill [1-9][0-9]*$/m.test(events);
    } catch {
      return false;
    }
  }
}
