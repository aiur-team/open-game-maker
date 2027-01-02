import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { checkPortable } from '../src/portable-check.js';

it('counts an action that only a controller has as reachable, on a button of its own', () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-portable-pad-'));
  const errors = (padButtons: string[], low?: object) => {
    const buttons = [{ action: 'ok', icon: 'confirm', label: 'OK', behavior: 'tap' }];
    const gameplay = { layout: 'stick', stick: 'move', buttons, padButtons };
    const controls = low ? { gameplay: { ...gameplay, landscape: 'low' }, low } : { gameplay };
    const render = { default: { api: 'canvas2d-subset', fit: 'integer' } };
    const manifest = {
      id: 'portable-pad',
      saveSchema: 1,
      inputs: { actions: { move: 'stick', ok: 'button', yes: 'button' }, controls },
      portable: { standard: 1, targets: ['mini'], requires: ['canvas2d-subset'], render },
    };
    writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify(manifest));
    return checkPortable(root).findings.flatMap(({ code, severity }) => (severity === 'error' ? [code] : []));
  };
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'main.ts'), 'export const entry = true;');
    expect(errors([])).toEqual(['unreachable-action']);
    expect(errors(['yes'])).toEqual([]);
    /* A controller never gets the buttons of a set that only a sideways touch screen shows. */
    const yes = { action: 'yes', icon: 'confirm', label: 'Yes', behavior: 'tap' };
    expect(errors([], { layout: 'tap', buttons: [yes] })).toEqual(['unreachable-action']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
