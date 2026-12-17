import { describe, expect, it } from 'vitest';

import { ApiError } from '../../../lib/api/client';
import { changelogFromText, changelogText, releaseErrorMessage } from './rules';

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
    expect(releaseErrorMessage(new ApiError(422, 'asset boss.glb is not publishable'))).toBe(
      'asset boss.glb is not publishable',
    );
  });
});
