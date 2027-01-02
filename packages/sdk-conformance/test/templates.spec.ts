import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { expect, it } from 'vitest';

/* The built runner: it serves the bundled host page from dist/. */
import { runConformance } from '../dist/runner.js';
import { CHECK_IDS, EDITOR_CHECK_IDS } from '../src/types.js';

/* This host runs the iGPU flags; CI and GM_VERIFY_SOFTWARE_GL=1 run SwiftShader. */
const software =
  loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } }).GM_VERIFY_SOFTWARE_GL === true;
const templates = fileURLToPath(new URL('../../../templates/', import.meta.url));

/* What a new game starts from keeps what it promises the editor (#3772). */
it.each(['game-3d', 'game-2d'])('gm-sdk check %s --editor: nothing fails', async (template) => {
  const outDir = mkdtempSync(join(tmpdir(), `gm-sdk-${template}-`));
  const report = await runConformance({
    ...{ gameDir: join(templates, template), outDir, softwareGl: software, editor: true },
  });
  expect(report.checks.filter((check) => check.status === 'fail')).toEqual([]);
  expect(report.checks.map((check) => check.id)).toEqual([...CHECK_IDS, ...EDITOR_CHECK_IDS]);
  const passed = report.checks.filter((check) => check.status === 'pass').map((check) => check.id);
  expect(passed).toEqual(expect.arrayContaining(['C1', 'C2', 'C3', 'C6', 'C7', 'C8', 'C15', 'C16', 'C17']));
  if (software) expect(report.gl).toBe('software');
  else expect(report.renderer).toMatch(/ANGLE \(Intel/);
  expect(report.stills).toHaveLength(2);
});
