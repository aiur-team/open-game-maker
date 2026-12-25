import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const source = fileURLToPath(new URL('../src', import.meta.url));
const manifests = fileURLToPath(new URL('../../contracts/fixtures/live-builds/manifests', import.meta.url));

/** The published games, by id and title. A new game joins the list with its manifest there. */
const games = readdirSync(manifests).flatMap((file) => {
  const { id, title } = JSON.parse(readFileSync(join(manifests, file), 'utf8')) as { id: string; title: string };
  return [id, title];
});

/** `houseOfCards`, `house-of-cards` and `House of Cards` are one name. */
const words = (text: string) =>
  ` ${text
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()} `;

/** What a file says that only a game adapter may say: a game's name, or a question which game this is. */
function gameKnowledge(text: string): string[] {
  const all = words(text);
  const named = games.filter((name) => all.includes(words(name)));
  const asked = /\b(?:gameId|gameTitle|gameName|game\.id|game\.title|manifest\.id|manifest\.title)\b/u.exec(text);
  return asked ? [...named, asked[0]] : named;
}

it('names no game in the module and does not ask which one runs', () => {
  const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(10);
  const found = files.flatMap((file) =>
    gameKnowledge(`${file}\n${readFileSync(join(source, file), 'utf8')}`).map((what) => `${file}: ${what}`),
  );
  expect(found).toEqual([]);
});

it('would find one', () => {
  expect(games).toContain('blobs');
  expect(gameKnowledge("if (id === 'blobs') wait();")).toEqual(['blobs']);
  expect(gameKnowledge('const goblinCellarSeats = 4;')).toEqual(['goblin-cellar', 'Goblin Cellar']);
  expect(gameKnowledge('if (manifest.id === other) wait();')).toEqual(['manifest.id']);
  expect(gameKnowledge('const seats = 4;')).toEqual([]);
});
