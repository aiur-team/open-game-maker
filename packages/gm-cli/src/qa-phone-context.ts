import { basename } from 'node:path';

import type { GmContext } from './command.js';
import { USER_AGENTS } from './qa-health-check.js';
import { qaBrowserCache } from './qa.js';

type Verify = typeof import('@ogm/gm-verify');
type Browser = Awaited<ReturnType<Verify['launch']>>;

/** The phone `gm qa play-check` plays on, portrait or landscape. */
export const playContext = ({ width, height }: { width: number; height: number }, userAgent: string) => ({
  viewport: { width, height },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
  userAgent,
  // The check's route must see the shell's API calls; a service worker would answer some of them itself.
  serviceWorkers: 'block' as const,
});

/** A new player's phone for `gm qa health-check`; Android keeps its HTTP cache per session file when the host asks. */
export function healthContext(
  verify: Verify,
  browser: Browser,
  ctx: GmContext,
  phone: { device: keyof typeof USER_AGENTS; deviceScaleFactor: number; sessionFile: string },
) {
  const options = {
    viewport: { width: 390, height: 844 },
    // Keep the CSS viewport while avoiding software WebKit's DPR 3 compositing starvation.
    deviceScaleFactor: phone.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    userAgent: USER_AGENTS[phone.device],
    serviceWorkers: 'block' as const,
  };
  return verify.openQaContext(browser, options, qaBrowserCache(ctx, basename(phone.sessionFile, '.env')));
}
