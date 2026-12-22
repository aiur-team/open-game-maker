import { reviewOptionImageReady, reviewRoundMediaReady } from './qa-review-media.js';
import { swipeReviewMedia as swipe } from './qa-review-touch.js';
import {
  COMMAND_ROW,
  mediaFailures,
  openReviewItem,
  optionFailures,
  reviewStep as step,
  settleMedia,
  swipeDeckFailures,
} from './qa-review-checks.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

/** Exercise the deployed older deck while a web rollout is pending. */
export async function legacyReviewSteps(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  still: (label: string) => Promise<void>,
  sendCommand: (button: ReturnType<Page['locator']>) => Promise<void>,
  expected: unknown,
  roundNote: string,
  pickNote: string,
) {
  const timeout = { timeout: 20_000 };
  await step('wait for round question', () => dialog.getByText('QA review round').waitFor(timeout));
  await step('wait for round video', () => dialog.locator('video').first().waitFor(timeout));
  await step('wait for round audio', () =>
    dialog
      .locator('audio')
      .first()
      .waitFor({ state: 'attached', ...timeout }),
  );
  await step('show the round', async () => {
    await settleMedia(dialog);
    await still('round');
    const failures = [...(await mediaFailures(dialog, 'the round')), ...(await swipeDeckFailures(page, dialog))];
    if (failures.length) throw new Error(failures.join('; '));
  });
  await step('load the round image, video and audio', async () => {
    await page.waitForFunction(reviewRoundMediaReady, null, timeout);
  });
  await step('swipe the round right and undo', async () => {
    await swipe(page, true);
    await page.getByRole('button', { name: 'Undo' }).click(timeout);
  });
  await step('swipe the round left with a note', async () => {
    await swipe(page, false);
    await page.getByLabel('Note (optional)').fill(roundNote, timeout);
    await page.getByRole('button', { name: 'Send changes' }).click(timeout);
    await dialog.getByRole('status').filter({ hasText: 'sent to agent' }).waitFor({ timeout: 90_000 });
  });
  await still('round-sent');
  await step('pick B on the Command with a note', async () => {
    await dialog.getByRole('button', { name: 'Close' }).click(timeout);
    await openReviewItem(page, COMMAND_ROW, timeout.timeout);
    await step('wait for Command question', () => dialog.getByText('QA: which one?').waitFor(timeout));
    await settleMedia(dialog);
    await still('command');
    await step('wait for Command image', () => page.waitForFunction(reviewOptionImageReady, null, timeout));
    const failures = [
      ...(await mediaFailures(dialog, 'the Command')),
      ...(typeof expected === 'number'
        ? await optionFailures(dialog, expected)
        : ['the fixture seed did not say how many options the Command carries']),
    ];
    if (failures.length) throw new Error(failures.join('; '));
    await swipe(page, false, '.worker-review-option img');
    await dialog.getByRole('button', { name: 'View option B', pressed: true }).waitFor(timeout);
    await step('wait for Command video', () => dialog.locator('video').first().waitFor(timeout));
    await step('wait for playable Command video', () =>
      page.waitForFunction(
        () => {
          const video = document.querySelector('.worker-review-option video') as HTMLVideoElement | null;
          return Boolean(video && video.readyState >= 2);
        },
        null,
        timeout,
      ),
    );
    await still('command-b');
    await swipe(page, false, '.worker-review-option video');
    await dialog.getByRole('button', { name: 'View option C', pressed: true }).waitFor(timeout);
    await step('wait for Command audio', () =>
      page.waitForFunction(
        () => {
          const audio = document.querySelector('.worker-review-option audio') as HTMLAudioElement | null;
          return Boolean(audio && audio.duration > 1);
        },
        null,
        timeout,
      ),
    );
    await still('command-c');
    await dialog.getByRole('button', { name: 'View option B' }).click(timeout);
    await dialog.getByRole('button', { name: /^Pick B/ }).click(timeout);
    const noteSheet = page.getByRole('dialog', { name: /^Pick B/ });
    await noteSheet.getByLabel('Note (optional)').fill(pickNote, timeout);
    await sendCommand(noteSheet.getByRole('button', { name: 'Send choice' }));
  });
}
