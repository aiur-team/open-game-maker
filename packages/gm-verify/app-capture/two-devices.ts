/** `gm qa two-devices`: one account opens a game on a second device while the first is still on, and plays there. */
import type { Page } from 'playwright';
import { createSaveServer, judgeTwoDevices, type Device } from '../src/qa/shell-checks';
import { runCheck, setHidden } from './shell-play';

const SAVE_MS = 10_000;
const SAVES = /\/api\/v1\/(?:games\/[^/]+\/saves|saves\/[^/]+)(\/[^?]*)?(?:\?.*)?$/u;

type WatchedWindow = Window & { __qaSaveFailed?: boolean };

/** Notices go away by themselves, so remember that this one was there. */
function watchForSaveFailed() {
  new MutationObserver(() => {
    if (document.body?.textContent?.includes('Save failed')) (window as WatchedWindow).__qaSaveFailed = true;
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

const saveFailedShown = (page: Page) => page.evaluate(() => (window as WatchedWindow).__qaSaveFailed === true);

await runCheck(async (open) => {
  const saves = createSaveServer();
  const openDevice = (device: Device) =>
    open({
      initScript: watchForSaveFailed,
      installRoutes: async (page) => {
        await page.route(SAVES, async (route) => {
          const request = route.request();
          const reply = saves.answer(device, {
            method: request.method(),
            path: SAVES.exec(request.url())![1] ?? '',
            headers: request.headers(),
            payload: request.postDataBuffer(),
          });
          if (reply.body instanceof Buffer) await route.fulfill(reply as { status: number; body: Buffer });
          else await route.fulfill({ status: reply.status, json: reply.body });
        });
      },
    });
  const wait = async (page: Page, done: () => boolean) => {
    for (const until = Date.now() + SAVE_MS; !done() && Date.now() < until;) await page.waitForTimeout(100);
  };

  const first = await openDevice('first');
  await first.play(2);
  const second = await openDevice('second');
  await second.play(5);
  /* A page that is left pauses its game, which then saves: first the device in use, then the one left behind. */
  await setHidden(second.page, true);
  await wait(second.page, () => saves.devices.second.saved > 0);
  await setHidden(first.page, true);
  await wait(first.page, () => saves.devices.first.heldBack + saves.devices.first.overLease > 0);
  return judgeTwoDevices(saves.devices, {
    first: await saveFailedShown(first.page),
    second: await saveFailedShown(second.page),
  });
});
