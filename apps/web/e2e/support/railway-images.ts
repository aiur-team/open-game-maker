import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const composeTest = fileURLToPath(new URL('../../../../ops/railway/compose-test.sh', import.meta.url));

/**
 * Build and start the API and rooms images as a Railway deploy would, with `settings` and the database that `save` writes.
 * Needs docker and takes minutes. The API answers at `origin` until `close`.
 */
export async function startRailwayImages(save: (file: string) => Promise<unknown>, settings: Record<string, string>) {
  const directory = await mkdtemp(join(tmpdir(), 'ogm-railway-images-'));
  const [database, env, done] = ['ogm.sqlite3', 'api.env', 'done'].map((name) => join(directory, name)) as [
    string,
    string,
    string,
  ];
  await save(database);
  await writeFile(
    env,
    Object.entries(settings)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(''),
  );
  const wait = `echo READY; until [ -e '${done}' ]; do sleep 1; done`;
  const child = spawn(composeTest, ['--env', env, '--database', database, '--then', wait], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  const close = async () => {
    await writeFile(done, '');
    await exited;
    await rm(directory, { force: true, recursive: true });
  };
  let output = '';
  try {
    await new Promise<void>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        if (/^READY$/mu.test(output)) resolve();
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      exited.then(() => reject(new Error(`the Railway images did not start:\n${output.slice(-3_000)}`)), reject);
    });
  } catch (error) {
    await rm(directory, { force: true, recursive: true });
    throw error;
  }
  return { origin: 'http://127.0.0.1:18300', close };
}
