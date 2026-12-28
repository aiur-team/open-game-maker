import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appWorker = fileURLToPath(new URL('..', import.meta.url));

/** Serve a build of the app with its Worker. */
export const startLocalWorker = (options: { assets: string; apiOrigin: string; script?: string }) =>
  runWorker(appWorker, [
    ...(options.script ? [options.script] : []),
    ...['--assets', options.assets, '--var', `API_ORIGIN:${options.apiOrigin}`],
  ]);

/**
 * Run the Worker in `root` with its real wrangler.toml in the local Workers runtime. It needs no account and no network.
 * It speaks TLS with a throwaway certificate, as the edge does; over plain HTTP `wrangler dev` rewrites Origin and
 * Location. `prepare` gets the scratch folder first: its `.dev.vars` holds secrets, and `v3/` what the bindings store.
 */
export async function runWorker(
  root: string,
  extra: string[],
  prepare: (scratch: string, config: string) => Promise<void> = async () => undefined,
) {
  const scratch = mkdtempSync(join(tmpdir(), 'ogm-worker-'));
  // wrangler writes scratch files beside its config or in its folder. A copy keeps them out of the checkout.
  const config = join(scratch, 'wrangler.toml');
  writeFileSync(config, readFileSync(join(root, 'wrangler.toml'), 'utf8').replace('main = "', `main = "${root}`));
  await prepare(scratch, config);
  const args = ['dev', ...extra, '--config', config, '--persist-to', scratch];
  args.push('--ip', '127.0.0.1', '--port', '0', '--inspector-port', '0', '--show-interactive-dev-session=false');
  args.push('--local-protocol', 'https', '--upstream-protocol', 'https');
  const child = spawn(join(appWorker, 'node_modules/.bin/wrangler'), args, {
    cwd: scratch,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      // eslint-disable-next-line no-restricted-properties -- a test starts wrangler from the caller's PATH.
      PATH: process.env.PATH,
      HOME: scratch,
      TMPDIR: scratch,
      CI: '1',
      FORCE_COLOR: '0',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_SEND_ERROR_REPORTS: 'false',
      WRANGLER_LOG_PATH: scratch,
    },
  });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const close = async () => {
    // wrangler stops the runtime it started. It stays in our process group, so a killed test run takes it along.
    child.kill('SIGTERM');
    await exited;
    rmSync(scratch, { force: true, recursive: true });
  };
  let output = '';
  const ready = new Promise<string>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const origin = /Ready on (https:\/\/127\.0\.0\.1:\d+)/u.exec(output)?.[1];
      if (origin) resolve(origin);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`wrangler dev stopped before it was ready:\n${output}`)));
    setTimeout(() => reject(new Error(`wrangler dev was not ready after 60 s:\n${output}`)), 60_000).unref();
  });
  try {
    return { origin: await ready, output: () => output, close };
  } catch (error) {
    await close();
    throw error;
  }
}
