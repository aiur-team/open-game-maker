import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadEnv } from '@ogm/config';
import { expect, it } from 'vitest';

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/runner.js', import.meta.url));

it('shows each control set on a touch screen and names a spot two sets give to different actions (#4927)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-app-capture-controls-'));
  const game = join(root, 'game');
  const out = join(root, 'shots');
  try {
    cpSync(fixture, game, { recursive: true });
    const manifestPath = join(game, 'manifest.json');
    const tap = (action: string) => ({ action, icon: 'action', label: action, behavior: 'tap', side: 'right' });
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.inputs = {
      actions: { attack: 'button', use: 'button', confirm: 'button' },
      controls: {
        gameplay: { layout: 'tap', buttons: [tap('attack')], landscape: 'low' },
        /* No player sees it next to another set of an upright screen. */
        low: { layout: 'tap', buttons: [tap('use')] },
        menu: { layout: 'tap', buttons: [tap('confirm')] },
        /* The same action in the same spot is no problem. */
        map: { layout: 'tap', buttons: [tap('attack')] },
      },
    };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const { GM_VERIFY_SOFTWARE_GL: software = false } = loadEnv('gm-verify-controls-test', {
      GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false },
    });
    await exec(process.execPath, [runner, game, out, '[]', '0', '0', software ? '1' : '0', '--test-fast'], {
      timeout: 390_000,
    });
    expect(JSON.parse(readFileSync(join(out, 'control-spots.json'), 'utf8'))).toEqual([
      { viewport: '390x844', problem: 'attack in gameplay and confirm in menu share a spot (100%)' },
      { viewport: '390x844', problem: 'confirm in menu and attack in map share a spot (100%)' },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 420_000);
