import { freezeAnimations } from './parity-design.js';
import type { Rect } from './score.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;

/**
 * Capture the player-visible shell while reading part coordinates from its game frame.
 *
 * The page runs on a paused fake clock that the capture advances, never faster than real time, until the first frame,
 * then by `settleMs`: a slow software renderer cannot hold the game's clock back, and the still does not drift. CSS
 * animations do not follow that clock, so they are frozen at `settleMs` as the design's are (`freezeAnimations`). `game`
 * is the same still with the host's chrome hidden, so it compares with a design whose host layer is hidden too.
 */
export async function captureLive(
  browser: Browser,
  url: string,
  width: number,
  height: number,
  scenario: string | undefined,
  storageState?: string,
  build?: string,
  head?: string,
  settleMs = 0,
  clockStart = Date.now(),
): Promise<{ image: Buffer; game: Buffer; parts: Record<string, Rect>; buildVerified: boolean }> {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    ...(storageState ? { storageState } : {}),
  });
  try {
    await context.clock.install({ time: clockStart });
    await context.clock.pauseAt(clockStart);
    await context.addInitScript(() => {
      window.addEventListener('gm-frame-ready', () => {
        Reflect.set(window, '__parityFrameReady', true);
      });
      const descriptor = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage');
      if (descriptor?.get && descriptor.set) {
        Object.defineProperty(MessagePort.prototype, 'onmessage', {
          configurable: true,
          get() {
            return descriptor.get!.call(this);
          },
          set(handler: unknown) {
            descriptor.set!.call(
              this,
              typeof handler === 'function'
                ? function (this: MessagePort, event: MessageEvent) {
                    let value = event.data;
                    if (typeof value === 'string') {
                      try {
                        value = JSON.parse(value);
                      } catch {
                        value = null;
                      }
                    }
                    if (value?.t === 'load.frame') Reflect.set(window, '__parityFrameReady', true);
                    return (handler as (event: MessageEvent) => unknown).call(this, event);
                  }
                : handler,
            );
          },
        });
      }
    });
    const page = await context.newPage();
    const tick = async () => {
      await page.clock.runFor(100);
      await page.waitForTimeout(100);
    };
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (!response?.ok()) throw new Error(`game navigation failed (${response?.status() ?? 'no response'})`);
    const deadline = Date.now() + 30_000;
    const findFrame = () =>
      page.frames().find((candidate) => {
        try {
          const target = new URL(candidate.url());
          return target.origin !== new URL(url).origin && /^\/(?:g|d)\/[^/]+\/[^/]+\//.test(target.pathname);
        } catch {
          return false;
        }
      });
    let frame = findFrame();
    while (!frame && Date.now() < deadline) {
      await tick();
      frame = findFrame();
    }
    if (!frame) throw new Error('game frame did not appear');
    const segments = new URL(frame.url()).pathname.split('/');
    const gameId = decodeURIComponent(segments[2] ?? '');
    if (build && decodeURIComponent(segments[3] ?? '') !== build)
      throw new Error('the player page did not mount the requested build');
    let buildVerified = false;
    if (build && head && gameId) {
      try {
        /* Readable by anyone who can play the build, not only its owner. */
        const endpoint = new URL(
          `/api/v1/games/${encodeURIComponent(gameId)}/builds/${encodeURIComponent(build)}/provenance`,
          url,
        );
        const answer = await context.request.get(endpoint.href, { timeout: 10_000 });
        if (answer.ok()) {
          const body = (await answer.json()) as { id?: unknown; gitSha?: unknown; status?: unknown };
          buildVerified = body.id === build && body.gitSha === head && body.status === 'tested';
        }
      } catch {
        /* A missing or inaccessible attestation cannot pass the gate. */
      }
    }
    const ready = Date.now() + 30_000;
    while (!(await page.evaluate(() => Reflect.get(window, '__parityFrameReady') === true))) {
      if (Date.now() > ready) throw new Error('game frame was not ready');
      await tick();
    }
    await page.clock.runFor(settleMs);
    for (const each of page.frames()) await each.evaluate(freezeAnimations, settleMs);
    const result = await frame.evaluate(() => {
      const state = window as unknown as { __gmParts?: () => Record<string, Rect>; __gmScenario?: string | null };
      return {
        scenario: state.__gmScenario ?? null,
        parts: state.__gmParts?.() ?? {},
        width: innerWidth,
        height: innerHeight,
      };
    });
    if (scenario && result.scenario !== scenario) throw new Error(`scenario ${scenario} did not start`);
    const element = await frame.frameElement();
    const bounds = await element.boundingBox();
    if (!bounds || !result.width || !result.height) throw new Error('game frame has no visible bounds');
    const parts = Object.fromEntries(
      Object.entries(result.parts).map(([name, box]) => [
        name,
        {
          ...box,
          x: (box.x * bounds.width) / result.width + bounds.x,
          y: (box.y * bounds.height) / result.height + bounds.y,
          w: (box.w * bounds.width) / result.width,
          h: (box.h * bounds.height) / result.height,
        },
      ]),
    );
    const image = await page.screenshot();
    await element.evaluate((frameElement) => {
      for (let node = frameElement as Element | null; node; node = node.parentElement)
        node.setAttribute('data-gm-parity-frame', '');
      const style = document.createElement('style');
      style.textContent =
        'body *:not([data-gm-parity-frame]) { visibility: hidden !important } [data-gm-parity-frame] { visibility: visible !important }';
      document.head.append(style);
    });
    return { image, game: await page.screenshot(), parts, buildVerified };
  } finally {
    await context.close();
  }
}
