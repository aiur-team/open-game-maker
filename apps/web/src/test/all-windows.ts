import { beforeAll } from 'vitest';

import { loadWindows } from '../app/menu-windows';

/* Imported by a test that looks at what the menu, its lists and the chats open, and not at its loading. */
beforeAll(loadWindows);
