/** `gm qa two-devices`: one account opens a game on a second device while the first is still on, and plays there. */
import type { Page } from 'playwright';
import { createSaveServer, judgeTwoDevices, type Device } from '../src/qa/shell-checks';
import { runCheck, setHidden } from './shell-play';

const SAVE_MS = 10_000;
/** A game that saves on a timer, not when paused, gets this long in play on the second device to save there. */
const PLAY_SECONDS = 60;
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
  /* Every save request, so a device that never saved can be told from one that never asked. */
  const requests: string[] = [];
  const started = Date.now();
  const openDevice = (device: Device) =>
    open({
      fromSave: device === 'second',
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
          const seconds = ((Date.now() - started) / 1000).toFixed(1);
          requests.push(
            `${seconds} ${device} ${request.method()} ${SAVES.exec(request.url())![1] || '/'} ${reply.status}`,
          );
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
  for (let played = 0; played < PLAY_SECONDS && !saves.devices.second.saved; played += 5) await second.play(5);
  /* A page that is left pauses its game, which then saves: first the device in use, then the one left behind. */
  await setHidden(second.page, true);
  await wait(second.page, () => saves.devices.second.saved > 0);
  /* The first device's failed heartbeats count too: wait for a new try, its pause-save. */
  const tries = () => saves.devices.first.heldBack + saves.devices.first.overLease;
  const before = tries();
  await setHidden(first.page, true);
  await wait(first.page, () => tries() > before);
  const result = judgeTwoDevices(saves.devices, {
    first: await saveFailedShown(first.page),
    second: await saveFailedShown(second.page),
  });
  return { ...result, measured: { ...result.measured, requests, skippedOnSecond: second.skipped } };
});
