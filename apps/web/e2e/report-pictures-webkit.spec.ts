import { existsSync } from 'node:fs';

import { test, webkit } from '@playwright/test';

import { reportPictureTests } from './support/report-pictures';

/* Safari's engine; the launch arguments of the other specs are Chromium's. */
test.use({ browserName: 'webkit', launchOptions: { args: [] } });
// eslint-disable-next-line no-restricted-properties
test.skip(!process.env.CI && !existsSync(webkit.executablePath()), 'WebKit is not installed on this machine');

reportPictureTests();
