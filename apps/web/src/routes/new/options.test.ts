import { describe, expect, it } from 'vitest';

import { AUDIO_STYLES, GENRE_SUGGESTED_TAGS, PACK_USE_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { STEP_ORDER, STATIC_STEPS, audioDirectionFrom, customScopeAnswerLimit, scopeChoicesFrom } from './options';

describe('new game options', () => {
  it('retains supported step keys and pick limits', () => {
    expect(STEP_ORDER).toEqual([
      'genre',
      'vibe',
      'family',
      'world',
      'players',
      'adjust',
      'sound',
      'fonts',
      'logo',
      'talk',
    ]);
    expect(STATIC_STEPS.genre.options).toHaveLength(15);
    expect(STATIC_STEPS.genre.max).toBe(3);
    expect(STATIC_STEPS.vibe.options).toHaveLength(11);
    expect(STATIC_STEPS.world.options).toHaveLength(11);
    expect(STATIC_STEPS.players.options.map(({ id }) => id)).toEqual(['single', 'multi']);
  });

  it('offers Tabletop, which suggests tabletop packs, and maps only offered genres to known tags', () => {
    const genres = STATIC_STEPS.genre.options.map(({ id }) => id);
    const tags = PACK_USE_TAGS.map(({ id }) => id);

    expect(STATIC_STEPS.genre.options).toContainEqual({ id: 'tabletop', label: 'Tabletop' });
    expect(suggestedTagsFor(['rpg', 'tabletop'])).toEqual(['use:tabletop']);
    expect(suggestedTagsFor(['rpg'])).toEqual([]);
    for (const [genre, suggested] of Object.entries(GENRE_SUGGESTED_TAGS)) {
      expect(genres).toContain(genre);
      for (const tag of suggested ?? []) expect(tags).toContain(tag);
    }
  });

  it('records the camera derived from the style pack in the scope', () => {
    expect(scopeChoicesFrom({ genre: { picks: ['platformer'] } }, 'isometric').pov).toBe('isometric');
  });

  it('carries the selected fonts into the scope choices', () => {
    const fonts = { gameText: { assetId: 't1:fonts/body@1', bold: true, italic: false } };
    expect(scopeChoicesFrom({}, undefined, fonts).fonts).toEqual(fonts);
    expect(scopeChoicesFrom({}).fonts).toBeUndefined();
  });

  it('serializes multi-picks and Other text into the landed scope contract', () => {
    expect(
      scopeChoicesFrom({
        genre: { picks: ['adventure', 'rpg'], other: 'delivery' },
        vibe: { picks: ['cozy'] },
        family: { picks: ['smallscaleint'] },
        world: { picks: ['sky'], other: 'rope bridges' },
        players: { picks: ['multi'] },
      }),
    ).toEqual({
      genre: 'Adventure, RPG, delivery',
      vibe: 'Cozy',
      family: 'smallscaleint',
      world: 'Sky islands',
      players: 'multi',
      pov: 'undetermined',
      other: 'world: rope bridges',
    });
  });

  it('keeps a custom genre in the genre field and reserves room for two preset picks', () => {
    const limit = customScopeAnswerLimit({}, 'genre')!;
    const typed = 'g'.repeat(limit);
    const picks = { genre: { picks: ['platformer', 'roguelike'], other: typed } };
    const serialized = scopeChoicesFrom(picks);
    expect(serialized.genre).toBe(`Platformer, Roguelike, ${typed}`);
    expect(serialized.genre.length).toBeLessThanOrEqual(200);
    expect(serialized.other).toBeUndefined();
    expect(scopeChoicesFrom({ genre: { picks: [], other: 'Delivery racing' } }).genre).toBe('Delivery racing');
  });
  it('reserves room for other custom answers', () => {
    const choices = { vibe: { picks: [], other: 'Quiet' }, world: { picks: [], other: 'Harbor' } };
    const used = ['vibe: Quiet', 'world: '].join('\n').length;
    expect(customScopeAnswerLimit(choices, 'world')).toBe(2000 - used);
  });

  it('turns a picked sound tile into the contract audio direction', () => {
    const style = AUDIO_STYLES[0]!;
    expect(audioDirectionFrom({ sound: { picks: [style.id] } })).toEqual({ style: style.style, mood: style.mood });
    expect(audioDirectionFrom({ sound: { picks: ['unknown'], other: 'drums made of rain' } })).toEqual({
      other: 'drums made of rain',
    });
    expect(audioDirectionFrom({})).toBeUndefined();
    expect(audioDirectionFrom({ sound: { picks: [] } })).toBeUndefined();
    expect(
      scopeChoicesFrom({
        genre: { picks: ['platformer'] },
        vibe: { picks: ['cozy'] },
        family: { picks: ['chunky-low-poly'] },
        sound: { picks: [style.id], other: 'light as air' },
        world: { picks: ['forest'] },
        players: { picks: ['single'] },
      }),
    ).toMatchObject({ audio: { style: style.style, mood: style.mood, other: 'light as air' } });
  });
});
