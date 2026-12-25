import { describe, expect, it } from 'vitest';

import { OGM_ENV_NAMES, OGM_ENV_UNITS } from '../src/names.js';

describe('OGM_ENV_NAMES', () => {
  it('contains unique uppercase names with documentation', () => {
    const names = OGM_ENV_NAMES.map(({ name }) => name);

    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(names.map((name) => name.toUpperCase()));
    expect(names.every((name) => /^[A-Z][A-Z0-9_]*$/.test(name))).toBe(true);
    expect(OGM_ENV_NAMES.every(({ doc }) => doc.trim().length > 0)).toBe(true);
  });

  it('lists every initializable unit independently of row ownership', () => {
    expect(OGM_ENV_UNITS).toEqual([
      'api',
      'rooms',
      'games',
      'commit',
      'voice-host',
      'repair',
      'intake',
      'drive-sync',
      'aiur',
      'backup',
      'gm',
      'web',
      'core-bump',
    ]);
  });

  it('keeps live ElevenLabs credentials and cleanup state in the voice-host unit', () => {
    expect(
      OGM_ENV_NAMES.filter(({ name }) => name.startsWith('ELEVENLABS_') || name === 'OGM_VOICE_CLEANUP_ROOT'),
    ).toEqual([
      {
        name: 'ELEVENLABS_API_KEY',
        unit: 'voice-host',
        kind: 'secret',
        doc: 'ElevenLabs API key for narration, and for the voice button when it is the provider',
      },
      {
        name: 'ELEVENLABS_AGENT_ID',
        unit: 'voice-host',
        kind: 'string',
        doc: 'ElevenLabs hosted conversational-agent id',
      },
      {
        name: 'OGM_VOICE_CLEANUP_ROOT',
        unit: 'voice-host',
        kind: 'path',
        doc: 'durable provider-conversation cleanup queue',
      },
    ]);
  });

  it('registers the provider-issued analytics token only for the manual report environment', () => {
    expect(OGM_ENV_NAMES.find(({ name }) => name === 'OGM_ASSET_CDN_R2_ANALYTICS_TOKEN')).toMatchObject({
      unit: 'asset-cdn',
      kind: 'secret',
    });
    expect(OGM_ENV_UNITS).not.toContain('asset-cdn');
  });

  it('flags only api, rooms and shared values for Railway, never ports, paths or NUC-only names', () => {
    const prod = OGM_ENV_NAMES.filter(({ prod }) => prod);

    expect(prod.map(({ name }) => name)).toEqual(expect.arrayContaining(['OGM_SESSION_SECRET', 'OGM_WS_TOKEN_SECRET']));
    expect(prod.every(({ unit }) => ['api', 'rooms', 'shared'].includes(unit))).toBe(true);
    expect(prod.filter(({ kind }) => kind === 'port' || kind === 'path')).toEqual([]);
    expect(prod.filter(({ name }) => /^(OGM_API_ROLE|OGM_\w+_INTERNAL_URL|AIUR_\w+)$/u.test(name))).toEqual([]);
  });
});
