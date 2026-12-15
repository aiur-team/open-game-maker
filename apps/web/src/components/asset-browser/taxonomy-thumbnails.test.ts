import { expect, it } from 'vitest';
import { categoryTaxonomyThumbnail, thumbnailTaxonomyPath } from './taxonomy-thumbnails';

const base = '/api/v1/games/game/assets/taxonomy/thumbnails/';
const url = base + 'a'.repeat(64);
const url2x = base + 'b'.repeat(64);
const path = ['visual', 'pixel-art', 'smallscaleint'];
const tree = (thumbnail: { url: string; url2x: string }, scope = 'allowed') => ({
  version: 1,
  scope,
  nodes: [
    {
      id: 'visual',
      children: [
        { id: 'hd', children: [{ id: 'smallscaleint', thumbnail: { url: base + 'c'.repeat(64), url2x } }] },
        { id: 'pixel-art', children: [{ id: 'smallscaleint', thumbnail }] },
      ],
    },
    {
      id: 'audio',
      children: [
        {
          id: 'voice',
          thumbnail,
          children: [{ id: 'dialogue', thumbnail, children: [{ id: 'voice-pack', thumbnail }] }],
        },
      ],
    },
  ],
});

it('translates only known legacy look positions and preserves complete descendant paths', () => {
  expect(thumbnailTaxonomyPath(['visual', 'pixel', 'smallscaleint', 'characters'])).toEqual([...path, 'characters']);
  expect(thumbnailTaxonomyPath(['visual', 'lowpoly', 'kenney'])).toEqual(['visual', 'low-poly', 'kenney']);
  expect(thumbnailTaxonomyPath(['visual', 'flat2d'])).toEqual(['visual', '2d']);
  expect(thumbnailTaxonomyPath(['audio', 'music', 'ambient', 'sound-pack'])).toEqual([
    'audio',
    'music',
    'ambient',
    'sound-pack',
  ]);
  expect(thumbnailTaxonomyPath(['audio', 'voice'])).toEqual(['audio', 'voice']);
  expect(thumbnailTaxonomyPath(['audio', 'voice', 'other', 'voice-pack'])).toEqual([
    'audio',
    'voice',
    'unknown',
    'voice-pack',
  ]);
  expect(thumbnailTaxonomyPath(['audio', 'voice', 'dialogue', 'voice-pack'])).toEqual([
    'audio',
    'voice',
    'dialogue',
    'voice-pack',
  ]);
  expect(thumbnailTaxonomyPath(['animation', 'pixel'])).toBeUndefined();
  expect(thumbnailTaxonomyPath(['visual', 'unknown-look'])).toBeUndefined();
});

it('reads only the exact node of the selected scope and game', () => {
  const data = tree({ url, url2x });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', path)).toEqual({ src: url, src2x: url2x, mode: 'cover' });
  expect(categoryTaxonomyThumbnail(data, 'game', 'all', path)).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'other-game', 'allowed', path)).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['smallscaleint'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['visual', 'pixel-art', 'missing'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'dialogue'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'unknown', 'voice-pack'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'missing'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'unknown', 'missing'])).toBeUndefined();
});

it.each([
  `https://other.invalid${url}`,
  `//other.invalid${url}`,
  `${url}?signed=123`,
  `${base}../${'a'.repeat(64)}`,
  `${base}short`,
])('refuses noncanonical primary thumbnail URL %s', (invalid) => {
  expect(categoryTaxonomyThumbnail(tree({ url: invalid, url2x }), 'game', 'allowed', path)).toBeUndefined();
});

it.each([url, 'https://other.invalid/tile', url2x.replace('/game/', '/other-game/')])(
  'uses the validated base image when density URL %s is unusable',
  (invalid) => {
    expect(categoryTaxonomyThumbnail(tree({ url, url2x: invalid }), 'game', 'allowed', path)).toEqual({
      src: url,
      src2x: undefined,
      mode: 'cover',
    });
  },
);
