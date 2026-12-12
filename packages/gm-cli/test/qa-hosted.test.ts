import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GmContext } from '../src/command.js';
import { hostedBuild } from '../src/qa-hosted.js';
import { tempDir } from './helpers.js';

describe('hosted QA app transport', () => {
  it('routes the configured games host through the signed-in app without putting the session in a URL', () => {
    const home = tempDir();
    const directory = join(home, '.config/ogm/env');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'api.env'),
      'OGM_GAMES_ORIGIN=https://games.example.test\nOGM_APP_ORIGIN=https://app.example.test\n',
    );
    writeFileSync(
      join(directory, 'qa.env'),
      'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=private-value\n',
    );
    const ctx = { home } as GmContext;
    const target = hostedBuild(ctx, 'https://games.example.test/g/game/build/?scenario=night');
    expect(target).toEqual({
      url: 'https://app.example.test/g/game?scenario=night&build=build',
      cookie: { name: 'session', value: 'private-value', url: 'https://app.example.test' },
    });
    expect(target?.url).not.toContain('private-value');
    expect(
      hostedBuild({ ...ctx, env: { OGM_ENFORCE_FRAME_ASSET_AUTH: '1' } }, 'https://games.example.test/g/game/build/'),
    ).toMatchObject({ requireAuthenticated: true });
    expect(hostedBuild(ctx, 'https://games.example.test/g/game/build/', true)).toEqual({
      url: 'https://app.example.test/g/game?build=build',
    });
    expect(hostedBuild(ctx, 'https://elsewhere.example.test/g/game/build/')).toBeUndefined();
    expect(() => hostedBuild(ctx, 'https://games.example.test/g/game/other/file.js')).toThrow(
      'expected a games-host build',
    );
    writeFileSync(
      join(directory, 'qa.env'),
      'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=private-value\nOGM_QA_SESSION_EXPIRES=2000-01-01T00:00:00Z\n',
    );
    expect(() => hostedBuild(ctx, 'https://games.example.test/g/game/build/')).toThrow('run ops/bin/ogm-qa-session');
    expect(hostedBuild(ctx, 'https://games.example.test/g/game/build/', true)?.url).toBe(
      'https://app.example.test/g/game?build=build',
    );
  });
});
