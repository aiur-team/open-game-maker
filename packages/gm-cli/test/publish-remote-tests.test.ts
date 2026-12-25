import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runRemoteTests } from '../src/publish-remote-tests.js';
import { tempDir } from './helpers.js';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

/** A stand-in for the operator's command: prints its arguments, then runs `body`. */
function command(body: string): string {
  const file = join(tempDir('gm-remote-tests-'), 'suite');
  writeFileSync(file, `#!/bin/sh\necho "args $*"\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const run = (cmd: string, timeoutMs = 10_000, folder = 'games/blobs') =>
  runRemoteTests(cmd, SHA, folder, timeoutMs, { PATH: '/usr/bin:/bin' });

describe('runRemoteTests (#4207)', () => {
  it('passes on exit status 0 and `exit=0 <sha>` for this commit, with the sha and folder appended', () => {
    const file = join(tempDir('gm-remote-tests-'), 'args');
    const cmd = command(`echo "$@" > ${file}\necho "exit=0 $2"`);
    expect(run(`${cmd}  --flag `)).toEqual({ result: 'passed' });
    expect(readFileSync(file, 'utf8')).toBe(`--flag ${SHA} games/blobs\n`);
  });

  it('reports failed tests for this commit with the tail of the output', () => {
    const result = run(command('echo "FAIL tests/a.test.ts"\necho "exit=1 $1"\nexit 1'));
    expect(result).toEqual({ result: 'failed', detail: expect.stringContaining('FAIL tests/a.test.ts') });
  });

  it('never takes another commit as a pass or a failure', () => {
    expect(run(command(`echo "exit=0 ${OTHER}"`)).result).toBe('unavailable');
    expect(run(command(`echo "exit=1 ${OTHER}"\nexit 1`)).result).toBe('unavailable');
  });

  it('is unavailable when the line and the exit status disagree, or the run could not start', () => {
    expect(run(command('echo "exit=0 $1"\nexit 1')).result).toBe('unavailable');
    expect(run(command('echo "exit=2 $1"\nexit 2')).result).toBe('unavailable');
    expect(run(command('exit 0')).result).toBe('unavailable');
  });

  it('is unavailable when the machine cannot be reached', () => {
    expect(run(command('echo "ssh: connect to host test-host: Connection refused" >&2\nexit 255'))).toEqual({
      result: 'unavailable',
      detail: expect.stringContaining('exit status 255'),
    });
    expect(run(join(tempDir('gm-remote-tests-'), 'missing')).result).toBe('unavailable');
  });

  it('stops waiting after its time limit and reports unavailable', () => {
    const started = Date.now();
    expect(run(command('exec sleep 30'), 300).result).toBe('unavailable');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('refuses a folder that is not a plain relative path before running anything', () => {
    const cmd = command('echo "exit=0 $1"');
    for (const folder of ['', '../x', 'games/../x', '/abs', 'games/a b', 'a;rm', '-games/x'])
      expect(run(cmd, 10_000, folder).result).toBe('unavailable');
  });
});
