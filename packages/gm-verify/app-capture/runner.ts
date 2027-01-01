/** Portable capture of the real app, using the same mocked APIs as its browser tests. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Locator } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';
import { REVIEW_VIEWPORTS, VIEWPORTS } from '@ogm/contracts';
import { captureFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { serveStatic } from '../src/server';
import { launch } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import { labelled } from '../src/qa/host-control';
import { encodeReviewClip } from '../src/qa/media';

import { gameFrame, openShell } from './open-shell';
import { captureStill, ScreenshotTimeout } from './still';
import { inspectPlayArea } from './play-area-dom';
import { fixedAspectMinimumFill, matchesPlayAreaAspect, measurePlayArea } from '../src/play-area';
import { measureImageDistortion, type ImageDistortion } from './image-distortion';
import { frameCovered, frameTransform } from './frame-geometry';
import { trackShadowRoots } from './capture-instrumentation';
import { inspectHostZones, inspectHudText, measureControlSpots } from './hud-dom';
import { hudProblems } from '../src/hud';

const [dist, out, tapsJson, editArg, videoArg, softwareArg, testFastArg, limitsJson, scenario, inputArg, pixelArtArg] =
  process.argv.slice(2);
if (!dist || !out || !tapsJson) throw new Error('missing capture arguments');
const taps = JSON.parse(tapsJson) as string[];
const design = JSON.parse(readFileSync(resolve(dist, 'design/design.json'), 'utf8')) as DesignDoc;
const manifestFile = captureFile(dist, 'manifest.json');
const manifest = manifestFile
  ? (JSON.parse(readFileSync(manifestFile, 'utf8')) as { title?: unknown; pixelArt?: boolean; tags?: unknown })
  : {};
const title = typeof manifest.title === 'string' ? manifest.title : 'Local game';
const declaredPixelArt =
  pixelArtArg === 'pixel-art' ||
  manifest.pixelArt === true ||
  (Array.isArray(manifest.tags) &&
    manifest.tags.some((tag: unknown) => typeof tag === 'string' && /^pixel[ -]art$/iu.test(tag)));
const web = fileURLToPath(new URL('./web/', import.meta.url));
console.error('shell capture: starting app server');
const server = await serveStatic(web);
// Only the browser fixture invokes the runner directly with this final argument; the CLI never does.
const fast = testFastArg === '--test-fast' || testFastArg === '--test-all-fast';
const settleMs = fast ? 1_000 : 14_000;
const screenshotTimeout = softwareArg === '1' ? 30_000 : 10_000;
const limits = limitsJson
  ? (JSON.parse(limitsJson) as { minFill?: number; maxOffset?: number; skip?: boolean })
  : undefined;
const measurements: (
  | { viewport: string; screen: string; fill: number; offset: number; ok: boolean }
  | { viewport: string; screen: string; ok: false; error: string; inactive?: boolean }
  | { viewport: string; screen: string; ok: true; skipped: true; reason: string }
)[] = [];
const distortions: ImageDistortion[] = [];
const pixelScaleUnchecked: { viewport: string; screen: string; reason: string }[] = [];
const pixelScales: { viewport: string; screen: string; x: number; y: number; ok: boolean }[] = [];
const hud: { viewport: string; screen: string; problem: string }[] = [];
try {
  mkdirSync(out, { recursive: true });
  const viewports = [...REVIEW_VIEWPORTS, 'desktop' as const].map((id) => VIEWPORTS[id]);
  for (const { width, height } of testFastArg === '--test-fast' ? viewports.slice(0, 1) : viewports) {
    const size = `${width}x${height}`;
    console.error(`shell capture: opening ${size}`);
    // A new browser per viewport releases WebGL resources between captures.
    const browser = await launch(softwareArg === '1', true);
    try {
      const { context, page, errors, recordingStartedAt } = await openShell(browser, {
        ...(scenario ? { scenario } : {}),
        game: { dist },
        server,
        web,
        design,
        title,
        width,
        height,
        deviceScaleFactor:
          width === 390 && height === 844 && testFastArg !== '--test-fast' ? 3 : fast || width === 1920 ? 1 : 2,
        desktop: width === 1920 && height === 1080,
        initScript: trackShadowRoots,
        ...(videoArg === '1' ? { videoDir: out } : {}),
      });
      try {
        await page.waitForFunction(() => document.querySelector('.game-loading-layer:not(.is-done)') === null, null, {
          timeout: 120_000,
        });
        if (softwareArg !== '1') await captureStill(page, undefined, `first frame at ${size}`, 5_000);
        await page.waitForTimeout(settleMs);
        const check = () => {
          if (errors.length) throw new Error(errors.join('\n'));
        };
        check();
        const measureImages = async (screen: string, still?: string) => {
          let pixelFrameDetected = declaredPixelArt;
          for (let attempt = 0; attempt < 3; attempt++) {
            const frames = page.frames();
            const frame = gameFrame(page);
            if (!frame) throw new Error(`game frame missing at ${size}`);
            pixelFrameDetected ||= await frame.evaluate(() =>
              Array.from(document.querySelectorAll('canvas')).some((canvas) =>
                ['pixelated', 'crisp-edges'].includes(getComputedStyle(canvas).imageRendering),
              ),
            );
            await Promise.all(
              frames.map((item) =>
                item.evaluate(() => (window as unknown as { __gmCapturePause?: () => void }).__gmCapturePause?.()),
              ),
            );
            try {
              const versions = await Promise.all(
                frames.map((item) =>
                  item.evaluate(
                    () => (window as unknown as { __gmCaptureVersion?: () => number }).__gmCaptureVersion?.() ?? -1,
                  ),
                ),
              );
              const findings: ImageDistortion[] = [];
              for (const capturedFrame of frames) {
                if (capturedFrame !== page.mainFrame()) {
                  const owner = await capturedFrame.frameElement();
                  const bounds = await owner.boundingBox();
                  if (
                    !(await owner.isVisible()) ||
                    !bounds ||
                    bounds.x + bounds.width <= 0 ||
                    bounds.y + bounds.height <= 0 ||
                    bounds.x >= width ||
                    bounds.y >= height
                  )
                    continue;
                  if (await frameCovered(capturedFrame)) continue;
                }
                findings.push(
                  ...(await measureImageDistortion(
                    capturedFrame,
                    size,
                    screen,
                    capturedFrame === frame,
                    await frameTransform(capturedFrame),
                  )),
                );
              }
              if (still)
                await captureStill(
                  page,
                  resolve(out, `${still}-${size}.png`),
                  `${still} at ${size}`,
                  screenshotTimeout,
                );
              const after = page.frames();
              const stable =
                frames.length === after.length &&
                frames.every((item, index) => item === after[index]) &&
                (
                  await Promise.all(
                    frames.map((item) =>
                      item.evaluate(
                        () => (window as unknown as { __gmCaptureVersion?: () => number }).__gmCaptureVersion?.() ?? -1,
                      ),
                    ),
                  )
                ).every((value, index) => value >= 0 && value === versions[index]);
              if (stable) {
                const frameBox = await (await frame.frameElement()).boundingBox();
                const frameWidth = await frame.evaluate(() => innerWidth);
                const frameHeight = await frame.evaluate(() => innerHeight);
                if (frameBox) {
                  const result = await frame.evaluate((declaredPixelArt) => {
                    let candidates = 0;
                    const canvases = Array.from(document.querySelectorAll('canvas')).flatMap((canvas) => {
                      const style = getComputedStyle(canvas);
                      const rect = canvas.getBoundingClientRect();
                      if (!declaredPixelArt && !['pixelated', 'crisp-edges'].includes(style.imageRendering)) return [];
                      candidates++;
                      if (
                        !canvas.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
                        !rect.width ||
                        !rect.height ||
                        !canvas.width ||
                        !canvas.height
                      )
                        return [];
                      return [
                        {
                          width: rect.width,
                          height: rect.height,
                          backingWidth: canvas.width,
                          logicalWidth: Number(canvas.dataset.gmLogicalWidth) || canvas.width,
                          backingHeight: canvas.height,
                          logicalHeight: Number(canvas.dataset.gmLogicalHeight) || canvas.height,
                          dpr: devicePixelRatio,
                        },
                      ];
                    });
                    return { canvases, candidates };
                  }, declaredPixelArt);
                  if ((declaredPixelArt || result.candidates > 0) && result.canvases.length === 0)
                    pixelScaleUnchecked.push({ viewport: size, screen, reason: 'no visible canvas' });
                  for (const canvas of result.canvases) {
                    const deviceWidth = ((canvas.width * frameBox.width) / frameWidth) * canvas.dpr;
                    const x = deviceWidth / canvas.logicalWidth;
                    const deviceHeight = ((canvas.height * frameBox.height) / frameHeight) * canvas.dpr;
                    const y = deviceHeight / canvas.logicalHeight;
                    const integer = (value: number) => value >= 1 && Math.abs(value - Math.round(value)) < 0.001;
                    pixelScales.push({
                      viewport: size,
                      screen,
                      x,
                      y,
                      ok:
                        integer(x) &&
                        integer(y) &&
                        integer(canvas.backingWidth / canvas.logicalWidth) &&
                        integer(canvas.backingHeight / canvas.logicalHeight) &&
                        integer(deviceWidth / canvas.backingWidth) &&
                        integer(deviceHeight / canvas.backingHeight),
                    });
                  }
                }
                if (!frameBox && pixelFrameDetected)
                  pixelScaleUnchecked.push({ viewport: size, screen, reason: 'game frame is hidden' });
                distortions.push(...findings);
                return;
              }
            } finally {
              await Promise.allSettled(
                frames.map((item) =>
                  item.evaluate(() => (window as unknown as { __gmCaptureResume?: () => void }).__gmCaptureResume?.()),
                ),
              );
            }
          }
          if (pixelFrameDetected)
            pixelScaleUnchecked.push({ viewport: size, screen, reason: 'screen changed during pixel measurement' });
          distortions.push({
            element: 'document',
            file: '',
            natural: 0,
            drawn: 0,
            viewport: size,
            screen,
            error: 'screen changed during image measurement',
          });
        };
        const measure = async (screen: string) => {
          if (!limits?.skip) {
            try {
              const frame = gameFrame(page);
              if (!frame) throw new Error(`game frame missing at ${size}`);
              const geometry = await frame.evaluate(inspectPlayArea, null);
              if (geometry.inactive !== undefined) {
                measurements.push({ viewport: size, screen, ok: false, error: geometry.inactive, inactive: true });
                return;
              }
              const frameBox = await (await frame.frameElement()).boundingBox();
              if (!frameBox) throw new Error('game frame is hidden');
              const scaleX = frameBox.width / geometry.viewport.width;
              const scaleY = frameBox.height / geometry.viewport.height;
              const board = geometry.board;
              if (
                frameBox.x + board.left * scaleX < 0 ||
                frameBox.y + board.top * scaleY < 0 ||
                frameBox.x + (board.left + board.width) * scaleX > width ||
                frameBox.y + (board.top + board.height) * scaleY > height
              )
                throw new Error('play area is clipped by shell viewport');
              const hostGeometry = await page.evaluate(inspectPlayArea, {
                left: frameBox.x + board.left * scaleX,
                top: frameBox.y + board.top * scaleY,
                width: board.width * scaleX,
                height: board.height * scaleY,
              });
              if (hostGeometry.inactive !== undefined) throw new Error(`game frame ${hostGeometry.inactive}`);
              if (geometry.aspect !== undefined && (!Number.isFinite(geometry.aspect) || geometry.aspect <= 0))
                throw new Error(`invalid play-area aspect at ${size}`);
              const minFill =
                limits?.minFill ??
                (geometry.aspect === undefined ? 0.9 : fixedAspectMinimumFill(geometry, geometry.aspect));
              const measurement = measurePlayArea(geometry, { minFill, maxOffset: limits?.maxOffset ?? 0.05 });
              measurements.push({
                viewport: size,
                screen,
                ...measurement,
                ok:
                  measurement.ok &&
                  (geometry.aspect === undefined || matchesPlayAreaAspect(geometry.board, geometry.aspect)),
              });
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              measurements.push({
                viewport: size,
                screen,
                ok: false,
                error: message,
              });
            }
          }
        };
        const measureHud = async (screen: string) => {
          try {
            const frame = gameFrame(page);
            const box = frame && (await (await frame.frameElement()).boundingBox());
            if (!frame || !box) throw new Error('game frame is hidden');
            const frameWidth = await frame.evaluate(() => innerWidth);
            const scale = box.width / frameWidth;
            const { texts, truncated } = await frame.evaluate(inspectHudText);
            const scaled = texts.map((item) => ({
              ...item,
              fontPx: item.fontPx * scale,
              rect: {
                left: box.x + item.rect.left * scale,
                top: box.y + item.rect.top * scale,
                width: item.rect.width * scale,
                height: item.rect.height * scale,
              },
            }));
            const problems = hudProblems(scaled, await page.evaluate(inspectHostZones));
            if (truncated) problems.push('more visible text than the HUD check reads; the rest is unchecked');
            for (const problem of problems) hud.push({ viewport: size, screen, problem });
          } catch (error) {
            hud.push({
              viewport: size,
              screen,
              problem: `could not read the HUD: ${error instanceof Error ? error.message : String(error)}`,
            });
          }
        };
        const desktop = width === 1920 && height === 1080;
        const press = (target: Locator) =>
          desktop ? target.click({ timeout: 45_000 }) : target.tap({ timeout: 45_000 });
        const runInput = async () => {
          for (const step of (inputArg || '').split(',').filter(Boolean)) {
            const [kind, value, y] = step.split(':');
            if (kind === 'wait') await page.waitForTimeout(Number(value));
            else if (kind === 'key') {
              const frame = gameFrame(page);
              if (!frame) throw new Error(`game frame missing at ${size}`);
              await (await frame.frameElement()).focus();
              const canvas = frame.locator('canvas:visible').first();
              if (await canvas.count()) await canvas.focus();
              await page.keyboard.press(value!);
            } else if (kind === 'tap') {
              const frame = gameFrame(page);
              if (!frame) throw new Error(`game frame missing at ${size}`);
              const box = await (await frame.frameElement()).boundingBox();
              const viewport = await frame.evaluate(() => ({ width: innerWidth, height: innerHeight }));
              const x = Number(value),
                gameY = Number(y);
              if (!box || x >= viewport.width || gameY >= viewport.height)
                throw new Error(`input tap outside game at ${size}`);
              const screenX = box.x + (x * box.width) / viewport.width;
              const screenY = box.y + (gameY * box.height) / viewport.height;
              if (desktop) await page.mouse.click(screenX, screenY);
              else await page.touchscreen.tap(screenX, screenY);
            } else throw new Error(`invalid input step: ${step}`);
          }
        };
        let clipStartS = 0;
        if (!taps.length) {
          clipStartS = Math.max(0, (Date.now() - recordingStartedAt) / 1000);
          await runInput();
        }
        await measureImages('play', 'play');
        await measure('play');
        await measureHud('play');
        console.error(`shell capture: play still captured at ${size}`);
        for (const text of taps) {
          const target = labelled(page.frameLocator('.game-frame iframe'), text).first();
          await target.waitFor({ state: 'visible', timeout: 45_000 });
          await measureImages(`before ${text}`);
          await press(target);
          await page.waitForTimeout(1_200);
          await measureImages(`after ${text}`);
          await measureHud(`after ${text}`);
        }
        if (!taps.length && !inputArg) clipStartS = Math.max(0, (Date.now() - recordingStartedAt) / 1000);
        if (taps.length) {
          clipStartS = Math.max(0, (Date.now() - recordingStartedAt) / 1000);
          await runInput();
          await page.waitForTimeout(fast ? 500 : 9_000);
          check();
          await measureImages('ingame', 'ingame');
          await measure('ingame');
          await measureHud('ingame');
        } else if (videoArg === '1') {
          await page.waitForTimeout(fast ? 500 : 9_000);
        }
        await measureControlSpots(page, manifest, out);
        await press(page.getByRole('button', { name: 'Menu', exact: true }).first());
        await page.waitForTimeout(1_500);
        check();
        await measureImages('menu', 'menu');
        await measure('menu');
        if (editArg === '1') {
          await press(page.getByRole('button', { name: 'Edit', exact: true }));
          await page.locator('.edit-workspace').waitFor({ timeout: 30_000 });
          await page.waitForFunction(
            () => {
              const host = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string; mode?: string } } })
                .__ogmHost;
              return host?.game?.mode === 'edit' && host.game.bridgeState === 'ready';
            },
            null,
            { timeout: 30_000 },
          );
          await page.waitForTimeout(1_500);
          check();
          await measureImages('edit', 'edit');
          await measure('edit');
        }
        const clipDuration = inputArg
          ? Math.max(20, Math.ceil((Date.now() - recordingStartedAt) / 1000 - clipStartS))
          : 20;
        const video = page.video();
        await context.close();
        if (videoArg === '1' && video)
          encodeReviewClip(await video.path(), resolve(out, `motion-${size}.mp4`), clipStartS, undefined, clipDuration);
      } finally {
        await context.close();
      }
      if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB');
    } catch (error) {
      if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB', { cause: error });
      throw error;
    } finally {
      await browser.close();
    }
  }
  // A title or results screen may have no active board. Keep the missing-board failure
  // when no screen in that viewport ever showed one.
  for (let i = 0; i < measurements.length; i++) {
    const item = measurements[i]!;
    if (
      'error' in item &&
      item.inactive &&
      item.screen !== (taps.length ? 'ingame' : 'play') &&
      measurements.some(
        (other) => other.viewport === item.viewport && other !== item && (!('error' in other) || !other.inactive),
      )
    ) {
      measurements[i] = {
        viewport: item.viewport,
        screen: item.screen,
        ok: true,
        skipped: true,
        reason: 'no active board',
      };
    }
  }
  writeFileSync(resolve(out, 'play-area.json'), JSON.stringify(measurements));
  writeFileSync(resolve(out, 'image-distortion.json'), JSON.stringify(distortions));
  writeFileSync(resolve(out, 'pixel-scales.json'), JSON.stringify(pixelScales));
  writeFileSync(resolve(out, 'pixel-scale-unchecked.json'), JSON.stringify(pixelScaleUnchecked));
  writeFileSync(resolve(out, 'hud.json'), JSON.stringify(hud));
} catch (error) {
  if (!(error instanceof ScreenshotTimeout)) throw error;
  console.error(error.message);
  process.exitCode = 42;
} finally {
  await server.close();
}
