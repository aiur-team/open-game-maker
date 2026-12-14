import { describe, expect, it } from 'vitest';
import { isReviewable, selectCards } from './build.js';
import { commandCard, type Media } from './cards.js';
import { filesDelta } from './bundle.js';

const image = (src: string): Media => ({ kind: 'img', src });
const resolve = (items: unknown[]) => items.map((item) => image(String(item)));

describe('review cards', () => {
  // The round key is how two posts of one review round become one card (#2153).
  it('reads the review round key a Command carries', () => {
    const command = {
      decision_id: 'd1',
      question: 'Which look?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 1 },
      context: { long_context_markdown: 'Round 2\n<!-- gm-decision-key:blobs/hud -->' },
      media: ['still.png'],
      options: [],
    };
    expect(commandCard('game', command, resolve).round).toBe('blobs/hud');
  });

  it('preserves gameplay play links and identifies cards that require one', () => {
    const command = {
      decision_id: 'd1',
      question: 'How does it play?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 1 },
      context: {
        long_context_markdown:
          '<!-- gm-choice-kind:gameplay -->\n<!-- gm-play-link:https://example.test/play/demo?scenario=test -->',
      },
      media: ['still.png'],
      options: [],
    };
    expect(isReviewable(commandCard('game', command, resolve))).toBe(true);
    expect(
      isReviewable(
        commandCard(
          'game',
          { ...command, context: { long_context_markdown: '<!-- gm-choice-kind:gameplay -->' } },
          resolve,
        ),
      ),
    ).toBe(false);
    expect(commandCard('game', command, () => [])).toMatchObject({
      requiresPlay: true,
      play: 'https://example.test/play/demo?scenario=test',
    });
    expect(
      commandCard(
        'game',
        { ...command, context: { long_context_markdown: '<!-- gm-choice-kind:gameplay -->' } },
        () => [],
      ),
    ).toMatchObject({ requiresPlay: true });
  });

  it('normalizes published links and refuses ordinary HTTPS pages', () => {
    const base = {
      decision_id: 'd2',
      question: 'Play?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 1 },
      media: ['still'],
      options: [],
    };
    const card = (url: string) =>
      commandCard(
        'game',
        {
          ...base,
          context: { long_context_markdown: `<!-- gm-choice-kind:gameplay -->\n<!-- gm-play-link:${url} -->` },
        },
        resolve,
      );
    expect(card('HTTPS://example.test/play/demo').play).toBe('https://example.test/play/demo');
    expect(isReviewable(card('https://example.test/not-a-build'))).toBe(false);
  });

  it('does not retain a previously answered card when its current version is blocked', () => {
    const old = {
      key: 'decision',
      repo: 'game',
      ticket: 1,
      decision: 'decision',
      title: 'Play?',
      at: '2026-12-02',
      mode: 'review' as const,
      shared: [image('still')],
      options: [],
    };
    const now = Date.now();
    expect(selectCards([], [old], { decision: now }, now)).toHaveLength(1);
    expect(selectCards([], [old], { decision: now }, now, {}, new Set(['decision']))).toEqual([]);
  });

  it('requires play if the native kind says gameplay despite a media marker', () => {
    const card = commandCard(
      'game',
      {
        decision_id: 'd3',
        kind: 'gameplay',
        question: 'Play?',
        created_at: '',
        ticket: { identifier: 1 },
        context: { long_context_markdown: '<!-- gm-choice-kind:media -->' },
        media: ['still'],
        options: [],
      },
      resolve,
    );
    expect(isReviewable(card)).toBe(false);
  });

  it('renders a matrix with originals first in each row', () => {
    const options = ['Hero / V1', 'Hero / Original', 'Mage / V1', 'Mage / Original'].map((label, index) => ({
      id: String(index),
      label,
      media: [label],
    }));
    const card = commandCard(
      'core',
      { decision_id: 'dec_1', question: 'Compare', created_at: '', ticket: { identifier: 4 }, options },
      resolve,
    );
    expect(card.mode).toBe('matrix');
    expect(card.rows?.map((row) => row.cells.map((cell) => cell.orig))).toEqual([
      [true, false],
      [true, false],
    ]);
  });
  it('maps one image per choice into independent verdict groups', () => {
    const card = commandCard(
      'core',
      {
        decision_id: 'dec_123',
        question: 'Pick a look',
        created_at: '2026-11-26T00:00:00Z',
        ticket: { identifier: '12' },
        media: ['a', 'b', 'c'],
        options: ['A', 'B', 'C'].map((label) => ({ id: label.toLowerCase(), label })),
      },
      resolve,
    );
    expect(card.mode).toBe('multi');
    expect(card.groups?.map((group) => group.media[0]?.src)).toEqual(['a', 'b', 'c']);
    expect(card.groups?.[0]?.options.map((option) => option.id)).toEqual(['like', 'dislike']);
    expect(card.shared).toEqual([]);
  });
  it('keeps shared media with simple review options', () => {
    const card = commandCard(
      'core',
      {
        decision_id: 'dec_1',
        question: 'Ready?',
        created_at: '2026-11-26T00:00:00Z',
        ticket: { identifier: 5 },
        media: ['preview'],
        options: [{ id: 'yes', label: 'Yes' }],
      },
      resolve,
    );
    expect(card.mode).toBe('review');
    expect(card.shared).toEqual([image('preview')]);
    expect(card.options[0]?.label).toBe('Yes');
  });
  it('rejects an audio pick if one choice has no playable audio', () => {
    const command = {
      decision_id: 'dec_audio',
      question: 'Which track?',
      created_at: '',
      ticket: { identifier: 5 },
      options: [
        { id: 'a', label: 'A', media: ['a.mp3'] },
        { id: 'b', label: 'B', media: [] },
      ],
    };
    const audio = (items: unknown[]): Media[] => items.map((item) => ({ kind: 'audio', src: String(item) }));
    expect(() => commandCard('core', command, audio)).toThrow('no playable audio for: b');
    command.options[1]!.media = ['b.mp3'];
    expect(commandCard('core', command, audio).groups).toHaveLength(2);
  });

  it('rejects a marked audio pick when no audio survives', () => {
    const command = {
      decision_id: 'dec_missing',
      question: 'Which track?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 5 },
      context: { long_context_markdown: '<!-- gm-choice-kind:audio -->' },
      options: ['a', 'b'].map((id) => ({ id, label: id, media: ['cover.png'] })),
    };
    expect(() =>
      commandCard('core', command, (items) => items.map((item) => ({ kind: 'img', src: String(item) }))),
    ).toThrow('no playable audio for: a, b');
  });

  it('keeps historical remote audio but refuses unverifiable new remote audio', () => {
    const command = {
      decision_id: 'dec_remote',
      question: 'Which track?',
      created_at: '2026-11-30T00:00:00Z',
      ticket: { identifier: 5 },
      options: ['a', 'b'].map((id) => ({ id, label: id, media: [`https://example.test/${id}.mp3`] })),
    };
    const audio = (items: unknown[]): Media[] => items.map((item) => ({ kind: 'audio', src: String(item) }));
    expect(commandCard('core', command, audio).groups).toHaveLength(2);
    command.created_at = '2026-12-02T00:00:00Z';
    expect(() => commandCard('core', command, audio)).toThrow('remote audio that cannot be verified');
  });
  it('rejects a visual choice with a missing option image', () => {
    const command = {
      decision_id: 'dec_visual',
      question: 'Which look?',
      created_at: '',
      ticket: { identifier: 5 },
      options: [
        { id: 'a', label: 'A', media: ['a.png'] },
        { id: 'b', label: 'B', media: [] },
      ],
    };
    expect(() => commandCard('core', command, resolve)).toThrow('no media for: b');
  });
  it('flags new media picks with fewer than eight options without rejecting historical picks', () => {
    const command = {
      decision_id: 'dec_audio',
      question: 'Which track?',
      created_at: '2026-12-01T03:01:06Z',
      ticket: { identifier: 5 },
      options: ['a', 'b', 'c'].map((id) => ({ id, label: id, media: [`${id}.mp3`] })),
    };
    const audio = (items: unknown[]): Media[] => items.map((item) => ({ kind: 'audio', src: String(item) }));
    expect(() => commandCard('core', command, audio)).toThrow('fewer than eight media options');
    command.created_at = '2026-11-30T00:00:00Z';
    expect(commandCard('core', command, audio).groups).toHaveLength(3);
    command.created_at = '2026-12-01T03:01:06Z';
    command.options = Array.from({ length: 8 }, (_, index) => ({
      id: `${index}`,
      label: `${index}`,
      media: [`${index}.mp3`],
    }));
    expect(commandCard('core', command, audio).groups).toHaveLength(8);
  });

  it('rejects a marked media pick even when every option shares its preview', () => {
    const command = {
      decision_id: 'dec_shared',
      question: 'Which look?',
      created_at: '2026-12-01T03:01:06Z',
      ticket: { identifier: 5 },
      context: { long_context_markdown: '<!-- gm-choice-kind:media -->' },
      options: ['a', 'b', 'c'].map((id) => ({ id, label: id, media: ['same.png'] })),
    };
    expect(() =>
      commandCard('core', command, (items) => items.map((item) => ({ kind: 'img', src: String(item) }))),
    ).toThrow('fewer than eight media options');
  });

  it('keeps marked gameplay choices with distinct previews reviewable', () => {
    const command = {
      decision_id: 'dec_gameplay',
      question: 'Which speed?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 5 },
      context: { long_context_markdown: '<!-- gm-choice-kind:gameplay -->' },
      options: ['a', 'b'].map((id) => ({ id, label: id, media: [`${id}.png`] })),
    };
    expect(
      commandCard('core', command, (items) => items.map((item) => ({ kind: 'img', src: String(item) }))).groups,
    ).toHaveLength(2);
  });

  it('retains a player on every audio option even when files are shared', () => {
    const command = {
      decision_id: 'dec_same',
      question: 'Which sound?',
      created_at: '2026-12-02T00:00:00Z',
      ticket: { identifier: 5 },
      context: { long_context_markdown: '<!-- gm-choice-kind:audio -->' },
      options: Array.from({ length: 8 }, (_, index) => ({ id: `${index}`, label: `${index}`, media: ['same.wav'] })),
    };
    const card = commandCard('core', command, (items) => items.map((item) => ({ kind: 'audio', src: String(item) })));
    expect(card.groups).toHaveLength(8);
    expect(card.groups?.every((group) => group.media[0]?.kind === 'audio')).toBe(true);
    expect(
      commandCard('core', { ...command, context: undefined }, (items) =>
        items.map((item) => ({ kind: 'audio', src: String(item) })),
      ).groups,
    ).toHaveLength(8);
  });
});

describe('publish delta', () => {
  it('uploads only changed files and deletes enough stale files for the cap', () => {
    expect(filesDelta({ 'm/a': 'same', 'm/c': 'new' }, { 'm/a': 'same', 'm/b': 'old' }, 2)).toEqual({
      'm/b': null,
      'm/c': 'm/c',
    });
    expect(filesDelta({ 'm/a': 'changed' }, { 'm/a': 'old' }, 2)).toEqual({ 'm/a': 'm/a' });
  });
  it('refuses a bundle that cannot fit even after stale files are deleted', () => {
    expect(() => filesDelta({ a: '1', b: '2' }, {}, 1)).toThrow();
    expect(() => filesDelta({ 'm/new': '1' }, { 'index.html': 'old' }, 1)).toThrow();
  });
});
