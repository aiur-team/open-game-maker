import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPublicAppOrigin, qaAppOrigin } from '../src/qa-origin.js';

function envDir(web: string, api = 'OGM_APP_ORIGIN=https://weaver.makeopen.games\n') {
  const dir = mkdtempSync(join(tmpdir(), 'qa-origin-'));
  writeFileSync(join(dir, 'web.env'), web);
  writeFileSync(join(dir, 'api.env'), api);
  return dir;
}

describe('qaAppOrigin (#2999: QA never opens the public Netlify app)', () => {
  it('uses the tailnet preview over the public app origin', () => {
    const dir = envDir(
      'OGM_PUBLIC_APP_ORIGIN=https://weaver.makeopen.games\nOGM_WEB_PREVIEW_ORIGIN=https://preview.ts.net:8444\n',
    );
    expect(qaAppOrigin({ OGM_ENV_DIR: dir })).toBe('https://preview.ts.net:8444');
  });

  it('refuses the public app, its aliases and netlify.app unless a manual run allows it', () => {
    const dir = envDir('OGM_PUBLIC_APP_ORIGIN=https://app.example\nOGM_APP_ALIAS_ORIGINS="https://bare.example"\n', '');
    for (const origin of [
      'https://weaver.makeopen.games',
      'https://makeopen.games',
      'https://x.netlify.app',
      'https://app.example',
      'https://bare.example',
      'https://app.example.:8444',
      'https://weaver.makeopen.games.',
      'https://x.netlify.app.',
    ])
      expect(() => qaAppOrigin({ OGM_ENV_DIR: dir }, origin)).toThrow(/refuses the public app/u);
    expect(qaAppOrigin({ OGM_ENV_DIR: dir, OGM_QA_ALLOW_PUBLIC: '1' }, 'https://app.example')).toBe(
      'https://app.example',
    );
    expect(() => qaAppOrigin({ OGM_ENV_DIR: envDir('') })).toThrow(/refuses the public app/u);
  });

  it('prefers OGM_QA_APP_ORIGIN and returns empty when nothing is configured', () => {
    const dir = envDir('OGM_WEB_PREVIEW_ORIGIN=https://preview.ts.net:8444\n');
    expect(qaAppOrigin({ OGM_ENV_DIR: dir, OGM_QA_APP_ORIGIN: 'http://127.0.0.1:5173' })).toBe('http://127.0.0.1:5173');
    expect(qaAppOrigin({ OGM_ENV_DIR: envDir('', '') })).toBe('');
    expect(isPublicAppOrigin('https://preview.example:8444')).toBe(false);
  });
});
