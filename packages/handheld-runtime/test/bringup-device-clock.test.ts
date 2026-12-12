import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, test } from 'vitest';

const helper = fileURLToPath(new URL('../pkg/bringup/read-clock.sh', import.meta.url));
let scratch: string;
let tool: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'ogm-bringup-clock-'));
  tool = join(scratch, 'firmware cpuclock');
  writeFileSync(tool, '#!/bin/sh\nprintf "%s\\n" "$CLOCK_OUTPUT"\nexit "$CLOCK_STATUS"\n', { mode: 0o700 });
});

afterAll(() => rmSync(scratch, { force: true, recursive: true }));

function readClock(output: string, options: { tool?: string; status?: string; emulated?: string } = {}) {
  return spawnSync('sh', [helper], {
    encoding: 'utf8',
    env: {
      OGM_BRINGUP_CLOCK_TOOL: options.tool ?? tool,
      OGM_BRINGUP_EMULATED: options.emulated ?? '0',
      CLOCK_OUTPUT: output,
      CLOCK_STATUS: options.status ?? '0',
    },
  });
}

test.each([
  ['cpuclock=1400000400 (lpf=2588484, post_div=2)', '1400000\n'],
  ['cpuclock=1400400000 (lpf=2587745, post_div=2)', '1400400\n'],
  ['1300', '1300000\n'],
])('reads physical clock output %s as kHz', (output, expected) => {
  const result = readClock(output);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe(expected);
});

test('reads the clock from the spruce v4.7.0 usage response', () => {
  const result = readClock('usage: cpuclock freq[MHz, 100 - 2400]\nnow cpuclock=1400000400 (lpf=2588484, post_div=2)', {
    status: '1',
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('1400000\n');
});

test.each(['unavailable', 'cpuclock=1300000000', '1300\n1400', '0', '2500'])('rejects clock output %s', (output) => {
  const result = readClock(output);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});

test('leaves the clock unmeasured when the firmware query is unavailable, fails, or is emulated', () => {
  for (const options of [{ tool: '' }, { status: '1' }, { emulated: '1' }]) {
    const result = readClock('1300', options);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  }
});
