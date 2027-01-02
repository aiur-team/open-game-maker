import { devices } from '@playwright/test';

import base from './playwright.config';

/* Local only, not committed: the desktop specs in Safari's engine. */
export default { ...base, projects: [{ name: 'desktop', use: { ...devices['Desktop Safari'], launchOptions: { args: [] }, serviceWorkers: 'block' as const } }] };
