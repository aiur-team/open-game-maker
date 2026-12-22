import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { expect, it, vi } from 'vitest';

import { tempDir } from './helpers.js';

const REQUEST_MOCK = fileURLToPath(new URL('../../../skills/gm-image-mock/scripts/request-mock.py', import.meta.url));

it('waits for the rest of an answer the broker is still writing, then takes it at once', async () => {
  const root = tempDir('gm-look-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'looks'));
  writeFileSync(join(root, 'questions.md'), 'Does the still match the target?');
  writeFileSync(join(root, 'still.png'), 'still');
  const args = ['--kind', 'look', '--name', 'slow', '--out', 'looks', '--prompt-file', 'questions.md'];
  const child = spawn('python3', ['-I', REQUEST_MOCK, ...args, '--ref', 'still.png', '--wait', '30'], { cwd: root });
  const out: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
  const closed = new Promise((resolve) => child.on('close', resolve));

  const requests = join(root, '.gm-mock/requests');
  const id = await vi.waitFor(
    () => {
      const file = existsSync(requests) && readdirSync(requests).find((name) => name.endsWith('.json'));
      if (!file) throw new Error('no request yet');
      return file.slice(0, -'.json'.length);
    },
    { timeout: 10_000 },
  );
  writeFileSync(join(root, 'looks', `${id}.look.md`), 'VERDICT: pass');
  const reply = JSON.stringify({ ok: true, file: `${id}.look.md` });
  const done = join(root, '.gm-mock/done', `${id}.json`);
  writeFileSync(done, reply.slice(0, 8));
  await sleep(600);
  expect(child.exitCode).toBeNull();

  const answeredAt = performance.now();
  writeFileSync(done, reply);
  expect(await closed).toBe(0);
  expect(Buffer.concat(out).toString().trim()).toBe(`looks/${id}.look.md`);
  // It used to look for an answer every 3 s, which was most of the look tests' time (#3637).
  expect(performance.now() - answeredAt).toBeLessThan(2_000);
});
