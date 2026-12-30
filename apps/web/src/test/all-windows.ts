import { beforeAll } from 'vitest';

import * as menuWindows from '../app/menu-windows';
import * as windows from '../app/windows';

/* Imported by a test that looks at what the menu, its lists and the chats open, and not at its loading. */
beforeAll(async () => {
  const all = Object.values({ ...windows, ...menuWindows });
  await Promise.all(all.map((window) => ('load' in window ? window.load() : undefined)));
});
