import { expect, test } from '@playwright/test';

import { openPlayMenu } from './support/sheet-game';
import { sheetTests } from './support/sheet-table';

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
    known: [{ ticket: '#4951', fault: /^(Shift\+)?Tab never reaches / }],
  },
]))
  (todo ? test.fixme : test)(title, ({ page }) => run(page));
