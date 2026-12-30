import { expect, test } from '@playwright/test';

import { openPlayMenu, openSampleGame } from './support/sheet-game';
import { sheetTests } from './support/sheet-table';
import { gameFrame } from './support/visibility';

/* The play menu's part of the table of every sheet (#4961). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own size');

for (const { title, todo, run } of sheetTests([
  { name: 'Play menu', open: (page) => openPlayMenu(page, 'Paused') },
  {
    name: 'Play menu with Sound open',
    open: async (page) => {
      const menu = await openPlayMenu(page, 'Paused', 'Sound');
      await expect(menu.getByRole('slider', { name: 'Music' })).toBeVisible();
      await menu.getByRole('button', { name: 'Resume' }).focus();
      return menu;
    },
  },
  { name: 'Play menu, More', open: (page) => openPlayMenu(page, 'More', 'More') },
  { name: 'Play menu, Accessibility', open: (page) => openPlayMenu(page, 'Accessibility', 'More', 'Accessibility') },
  { name: 'Play menu, Game options', open: (page) => openPlayMenu(page, 'Game options', 'More', 'Game options') },
  { name: 'Play menu, Credits', open: (page) => openPlayMenu(page, 'Credits', 'More', 'Credits') },
  { name: 'Play menu, Report a bug', open: (page) => openPlayMenu(page, 'Report a bug', 'Report a bug') },
  {
    name: 'Controls',
    open: (page) => openPlayMenu(page, 'Controls', 'More', 'Controls'),
    known: [
      { ticket: '#4951', fault: /^(Shift\+)?Tab never reaches / },
      { ticket: '#4972', fault: /^d-pad never reaches select "Edit"$/ },
    ],
  },
  {
    name: 'New run',
    open: async (page) => {
      await openSampleGame(page);
      await gameFrame(page)!.evaluate(() =>
        (window as Window & { __fixture: { send(type: string, payload: object): void } }).__fixture.send(
          'host.runOptions',
          { title: 'New run', options: ['hints', 'level', 'rounds'] },
        ),
      );
      return page.getByRole('dialog', { name: 'New run' });
    },
    known: [{ ticket: '#4975', fault: /^(Shift\+)?Tab (leaves the sheet from|never reaches) / }],
  },
  {
    name: 'Loading menu',
    open: async (page) => {
      await openSampleGame(page, { drawn: false });
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      return page.getByRole('dialog', { name: 'Game menu', exact: true });
    },
  },
  { name: 'Saves, slots and recovery', todo: 'the sample game keeps no saves' },
  { name: 'Sign in to keep saving', todo: 'the sample session never ends during a game' },
  { name: 'Invite', todo: 'needs a room on the rooms server, as in invite-window.spec.ts' },
  { name: 'Room members', todo: 'needs a room on the rooms server, as in multiplayer-pause.spec.ts' },
]))
  (todo ? test.fixme : test)(title, ({ page }) => run(page));
