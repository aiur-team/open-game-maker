import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vitest';

const helper = fileURLToPath(new URL('../pkg/bringup/run-with-deadline.sh', import.meta.url));

test('bounds a slow Blobs child when the firmware has no usable timeout applet', () => {
  const result = spawnSync('sh', [helper, '1', 'sleep', '4'], { timeout: 3500 });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(124);
});

test('preserves the child exit status and cancels the pending deadline', () => {
  const result = spawnSync('sh', [helper, '10', 'sh', '-c', 'exit 7'], { timeout: 3500 });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(7);
});
