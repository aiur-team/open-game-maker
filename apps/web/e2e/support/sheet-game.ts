import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from '../fixtures/auth-routes';
import { installMenuData } from './game-menu-data';
import { installGameApi } from './mock-game-api';
import { openReadyGame } from './ready-game';

const fixture = (file: string) => readFileSync(new URL(`../fixtures/bridge-game/${file}`, import.meta.url), 'utf8');

/* A stick, two buttons, keys to remap and an option of each kind, so that every page of the play menu has its controls. */
const declared = {
  inputs: {
    actions: { move: 'stick', block: 'button', potion: 'button' },
    controls: {
      gameplay: {
        layout: 'stick',
        stick: 'move',
        buttons: [
          { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
          { action: 'potion', icon: 'heart', label: 'Potion', behavior: 'tap' },
        ],
      },
    },
  },
  controlBindings: { KeyB: 'block', KeyP: 'potion' },
  gameOptions: [
    { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
    {
      id: 'level',
      label: 'Level',
      kind: 'choice',
      default: 'easy',
      choices: [
        { value: 'easy', label: 'Easy' },
        { value: 'hard', label: 'Hard' },
      ],
    },
    { id: 'rounds', label: 'Rounds', kind: 'number', default: 3, min: 1, max: 9, step: 1 },
  ],
};

/** The sample game for its maker, running, or still loading when it has not drawn yet. */
export async function openSampleGame(page: Page, { drawn = true } = {}) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installMenuData(page);
  const manifest = JSON.stringify({ ...(JSON.parse(fixture('manifest.json')) as object), ...declared });
  const html = fixture('index.html').replace("await (await fetch('./manifest.json')).json()", manifest);
  await page.route('**/api/v1/artifacts/bytes/game/*/index.html*', (route) => {
    if (!drawn) return; /* a game that never answers keeps loading */
    return route.fulfill({
      headers: {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': 'text/html',
        'x-ogm-transformed-integrity': 'identity',
        'cache-control': 'no-store',
      },
      body: html.replaceAll('new URL(document.referrer).origin', JSON.stringify(new URL(route.request().url()).origin)),
    });
  });
  if (drawn) return openReadyGame(page);
  await page.goto('/g/game?test');
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeVisible();
}

/** The play menu, then the named buttons in it one after the other. The last one's window is `name`. */
export async function openPlayMenu(page: Page, name: string, ...path: string[]): Promise<Locator> {
  await openSampleGame(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  for (const button of path) await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
  return page.getByRole('dialog', { name, exact: true });
}
