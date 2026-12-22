import { readFileSync } from 'node:fs';

import {
  AgreedScope,
  AudioDirection,
  ScopeChoices,
  ScopeSession,
  audioDirectionText,
  hasAudioDirection,
} from '../src/scope.js';
import { describe, expect, it } from 'vitest';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/scope/${name}.json`, import.meta.url), 'utf8'));
}

describe('scope contracts', () => {
  it('reads a saved Simple low poly choice as Detailed low poly and accepts Stylized 3D', () => {
    const choices = fixture('choices') as Record<string, unknown>;
    expect(ScopeChoices.parse({ ...choices, family: 'simple-low-poly' }).family).toBe('detailed-low-poly');
    expect(ScopeChoices.parse({ ...choices, family: 'stylized-3d' }).family).toBe('stylized-3d');
  });

  it('keeps only the optional game text font in the creation choices', () => {
    const choices = fixture('choices') as Record<string, unknown>;
    const gameText = { assetId: 't1:fonts/body@1', family: 'Alegreya', bold: false, italic: true };
    expect(ScopeChoices.parse({ ...choices, fonts: { gameText } }).fonts).toEqual({ gameText });
    expect(ScopeChoices.parse({ ...choices, fonts: { title: { assetId: 'old' }, gameText } }).fonts).toEqual({
      gameText,
    });
    expect(ScopeChoices.safeParse({ ...choices, fonts: { gameText: { assetId: '' } } }).success).toBe(false);
  });

  it('passes asset preferences with category paths and individual votes to the planner', () => {
    const choices = fixture('choices') as Record<string, unknown>;
    const assetPreferences = [
      { id: 'category', name: 'Props', review: 'want', categoryPath: ['visual', 'props'] },
      { id: 'track@1', name: 'March', review: 'avoid' },
      { id: 'track@2', name: 'Waltz', note: 'Only use in menus' },
    ];
    expect(ScopeChoices.parse({ ...choices, assetPreferences }).assetPreferences).toEqual(assetPreferences);
    expect(ScopeChoices.safeParse({ ...choices, assetPreferences: [{ id: 'asset', name: 'Asset' }] }).success).toBe(
      false,
    );
  });

  it('bounds oversized asset preference requests while allowing a substantial selection', () => {
    const base = fixture('choices') as Record<string, unknown>;
    const preference = { id: 'track', name: 'Track', note: 'x'.repeat(2000) };
    expect(ScopeChoices.safeParse({ ...base, assetPreferences: Array(100).fill(preference) }).success).toBe(true);
    expect(ScopeChoices.safeParse({ ...base, assetPreferences: Array(500).fill(preference) }).success).toBe(false);
  });

  it('accepts the worked choices and agreed scope fixtures', () => {
    expect(ScopeChoices.parse(fixture('choices'))).toMatchObject({
      players: 'single',
      audio: { style: 'chiptune', mood: 'playful' },
    });
    expect(AgreedScope.parse(fixture('agreed'))).toMatchObject({
      revision: 1,
      title: 'Fox Workshop',
      tickets: [{ key: 'T1', title: 'Build the workshop loop' }],
    });
    expect(
      ScopeSession.parse({
        id: 's_88000000-0000-4000-8000-000000000001',
        game_id: 'g_88000000-0000-4000-8000-000000000001',
        creator_id: 'u_88000000-0000-4000-8000-000000000001',
        job_id: 'j_88000000-0000-4000-8000-000000000001',
        status: 'revising',
        revision: 1,
        choices: fixture('choices'),
        scope: fixture('agreed'),
        at: '2026-11-01T18:00:00.000Z',
      }),
    ).toMatchObject({ status: 'revising', revision: 1 });
  });

  it('rejects an unsupported player mode and an incomplete ticket', () => {
    const choices = fixture('choices') as Record<string, unknown>;
    expect(ScopeChoices.safeParse({ ...choices, players: 'coop' }).success).toBe(false);
    const agreed = fixture('agreed') as { tickets: Array<Record<string, unknown>> };
    const [{ title: _title, ...missingTitle }] = agreed.tickets;
    expect(AgreedScope.safeParse({ ...agreed, tickets: [missingTitle] }).success).toBe(false);
    expect(AgreedScope.safeParse({ ...agreed, revision: 0 }).success).toBe(false);
    const { revision: _revision, ...legacyAgreement } = agreed as Record<string, unknown>;
    expect(AgreedScope.parse(legacyAgreement).revision).toBe(1);
  });

  it('reads the audio direction as a direction, not pack ids, and refuses an empty one', () => {
    expect(AudioDirection.parse({ style: 'orchestral' })).toEqual({ style: 'orchestral' });
    expect(AudioDirection.parse({ mood: 'tense' })).toEqual({ mood: 'tense' });
    expect(AudioDirection.parse({ other: 'drums made of rain' })).toEqual({ other: 'drums made of rain' });
    expect(AudioDirection.safeParse({ style: 'orchestral', packs: ['pixabay'] }).success).toBe(false);
    expect(hasAudioDirection(AudioDirection.parse({ style: 'chiptune', mood: 'playful' }))).toBe(true);
    expect(hasAudioDirection(AudioDirection.parse({}))).toBe(false);
    expect(hasAudioDirection(undefined)).toBe(false);
    expect(audioDirectionText({ style: 'chiptune', mood: 'playful' })).toBe('chiptune, playful');
    expect(audioDirectionText({ other: 'drums made of rain' })).toBe('drums made of rain');
  });
});
