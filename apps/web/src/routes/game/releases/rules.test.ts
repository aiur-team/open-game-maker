import { describe, expect, it } from 'vitest';

import { ApiError } from '../../../lib/api/client';
import { changelogFromText, changelogText, musicText, releaseErrorMessage } from './rules';

describe('release rules', () => {
  it('assembles the server changelog into one editable public value', () => {
    expect(
      changelogText({
        summary: 'A better dungeon',
        items: [
          { kind: 'add', text: 'Added a boss room' },
          { kind: 'fix', text: 'Fixed the bridge' },
        ],
      }),
    ).toBe('A better dungeon\n\nAdded a boss room\n\nFixed the bridge');
  });

  it('keeps individual release notes and their classifications when publishing edited text', () => {
    expect(
      changelogFromText('A better dungeon\n\nAdded a boss room\n\n- Fixed the bridge', {
        summary: 'A better dungeon',
        items: [{ kind: 'add', impact: 'major', text: 'Added a boss room' }],
      }),
    ).toEqual({
      summary: 'A better dungeon',
      items: [
        { kind: 'add', impact: 'major', text: 'Added a boss room' },
        { kind: 'change', text: 'Fixed the bridge' },
      ],
    });
  });

  it('preserves a note link and classification when its wording is edited', () => {
    expect(
      changelogFromText('Summary\n\nAdded forests', {
        summary: 'Summary',
        items: [
          { kind: 'add', impact: 'minor', text: 'Added forest levels', url: 'https://github.com/example/game/pull/42' },
        ],
      }),
    ).toMatchObject({
      items: [{ kind: 'add', impact: 'minor', text: 'Added forests', url: 'https://github.com/example/game/pull/42' }],
    });
  });

  it('keeps multiline summaries and notes intact on an unchanged or edited publish', () => {
    const original = {
      summary: 'Dungeon\nchanges',
      items: [{ kind: 'add' as const, impact: 'minor' as const, text: 'Added a forest\nwith new paths' }],
    };
    expect(changelogFromText(changelogText(original), original)).toEqual(original);
    expect(changelogFromText('Dungeon\nchanges\n\nAdded forests\nwith new paths', original)).toEqual({
      summary: 'Dungeon\nchanges',
      items: [{ kind: 'add', impact: 'minor', text: 'Added forests\nwith new paths' }],
    });
  });

  it('keeps a note with blank lines when only the summary changes', () => {
    const original = {
      summary: 'Before',
      items: [{ kind: 'add' as const, source: 'pr:12', text: 'First paragraph\n\nSecond paragraph' }],
    };
    expect(changelogFromText('After\n\nFirst paragraph\n\nSecond paragraph', original)).toEqual({
      summary: 'After',
      items: original.items,
    });
  });

  it('retains server gate and pointer reasons for the dialog', () => {
    expect(releaseErrorMessage(new ApiError(409, { error: 'protected_pointer', rule: 'tag must advance' }))).toContain(
      'tag must advance',
    );
    expect(releaseErrorMessage(new ApiError(409, { error: 'release_notes_stale' }))).toContain('Rebuild');
    for (const code of ['design_superseded', 'build_superseded', 'commit_unavailable', 'release_check_required'])
      expect(releaseErrorMessage(new ApiError(409, { error: code }))).toMatch(/^[A-Z][^{}_]+\.$/u);
    const verdict = { allowed: false, reasons: [{ code: 'denylist', detail: 'game changed since the build' }] };
    expect(releaseErrorMessage(new ApiError(403, { verdict }))).toBe(
      'The game has changed since this version was built. Your changes go live with the next one.',
    );
    expect(releaseErrorMessage(new ApiError(422, 'asset boss.glb is not publishable'))).toBe(
      'asset boss.glb is not publishable',
    );
  });
});

describe('musicText', () => {
  const MB = 1024 * 1024;
  it.each([
    [{ added: 84 * MB, total: 90 * MB, estimated: false }, 'Music added: 84 MB'],
    [{ added: 84 * MB, total: 84 * MB, estimated: true }, 'Music added: about 84 MB'],
    [{ added: 280 * MB, total: 280 * MB, estimated: false }, 'Music added: 280 MB, limit 256 MB'],
    [{ added: 60 * MB, total: 260 * MB, estimated: true }, 'Music added: about 60 MB, 260 MB in all, limit 256 MB'],
    [{ added: 256 * MB + 1, total: 256 * MB + 1, estimated: false }, 'Music added: 257 MB, limit 256 MB'],
  ])('reads %o as %s', (music, text) => {
    expect(musicText({ ...music, limit: 256 * MB })).toBe(text);
  });
});
