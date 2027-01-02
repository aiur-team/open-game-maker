import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { matchesConfiguredOrigin } from '../../qa-games-cache.js';
import { measureBlankFrameRate, measureRenderedFrameRate } from '../../qa-frame-control.js';
import {
  boundedResume,
  BrowserStoppedError,
  FrameControlError,
  NoBrowserElsewhere,
  openResumeBrowser,
  resumeFailures,
  RESUME_RESULTS,
  VIEWPORTS,
  sampleResumeSelection,
  stopWithoutAnswer,
  withoutLostSamples,
  waitForBackground,
  type ResumeSample,
} from '../../qa-resume-check.js';
import { readEnvFile } from '../publish/index.js';

export const command: GmCommand = {
  name: 'qa resume-check',
  summary: 'check the real games list after simulated background periods in WebKit',
  usage: '--app <app origin> --out <dir>',
  example: 'qa resume-check --app https://app.example --out assets-local/review/app/resume-check',
  flags: {
    app: { type: 'string', help: 'configured app origin' },
    out: { type: 'string', help: 'resume timings and stills' },
  },
  async run(ctx, args, flags) {
    const app = typeof flags.app === 'string' ? flags.app.replace(/\/$/u, '') : '';
    if (args.length || !URL.canParse(app) || !/^https?:$/u.test(new URL(app).protocol) || typeof flags.out !== 'string')
      throw new UsageError('provide --app and --out', 'gm help qa resume-check');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    if (!matchesConfiguredOrigin(app, qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir })))
      throw new UsageError('--app must match the QA app origin (the tailnet preview)', 'gm help qa resume-check');
    const qa = readEnvFile(join(envDir, 'qa.env'));
    if (!qa.OGM_QA_SESSION_COOKIE_NAME || !qa.OGM_QA_SESSION_COOKIE) {
      ctx.err('qa resume-check: QA session missing; run ops/bin/ogm-qa-session');
      return EXIT.failed;
    }
    const out = resolve(ctx.cwd, flags.out);
    /* The browsers of the input check, on a computer that is fast enough to judge (ops/webkit-server). */
    const elsewhere = ctx.env?.OGM_INPUT_CHECK_WEBKIT || readEnvFile(join(envDir, 'api.env')).OGM_INPUT_CHECK_WEBKIT;
    const ranOn = elsewhere ? 'another computer' : 'this computer';
    const describe = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
    let inconclusive = false;
    const controls: { viewport: string; backgroundMs: number | null; kind: 'blank' | 'rendered'; fps: number }[] = [];
    const report = (samples: ResumeSample[], failures: string[], writeReport = true) => {
      let reportWritten = false;
      if (writeReport) {
        try {
          writeFileSync(
            join(out, 'resume-check.json'),
            `${JSON.stringify({ verdict: inconclusive ? 'inconclusive' : failures.length ? 'fail' : 'pass', browser: ranOn, samples, failures, controls, note: 'Simulated visibility events; physical iOS backgrounding is unchecked.' }, null, 2)}\n`,
          );
          reportWritten = true;
        } catch (error) {
          failures.push(`could not write resume report: ${describe(error)}`);
        }
      }
      if (ctx.json)
        printJson(ctx, {
          verdict: inconclusive ? 'inconclusive' : failures.length ? 'fail' : 'pass',
          out,
          browser: ranOn,
          samples,
          failures,
          controls,
          unchecked: ['physical iOS suspension'],
        });
      else {
        for (const failure of failures) ctx.err(failure.startsWith('inconclusive:') ? failure : `fail: ${failure}`);
        ctx.out(
          `${inconclusive ? 'inconclusive' : failures.length ? 'fail' : 'pass'}: simulated WebKit resume, browser on ${ranOn}; ${reportWritten ? `report in ${out}` : 'report unavailable'}`,
        );
      }
      return inconclusive ? EXIT.host : failures.length ? EXIT.failed : EXIT.ok;
    };
    try {
      mkdirSync(out, { recursive: true });
      for (const name of RESUME_RESULTS) rmSync(join(out, name), { force: true });
    } catch (error) {
      return report([], [`resume check failed: ${describe(error)}`], false);
    }
    let browser: Awaited<ReturnType<typeof openResumeBrowser>>;
    try {
      browser = await openResumeBrowser(app, elsewhere);
    } catch (error) {
      inconclusive = error instanceof NoBrowserElsewhere;
      return report([], [`${inconclusive ? 'inconclusive' : 'resume check failed'}: ${describe(error)}`]);
    }
    let samples: ResumeSample[] = [];
    const failures: string[] = [];
    const viewportErrors: unknown[] = [];
    const checkFrameControl = async (
      viewport: { width: number; height: number },
      name: string,
      backgroundMs: number | null,
    ) => {
      const fps = await measureBlankFrameRate(browser, viewport).catch((error: unknown) => {
        throw new FrameControlError(`inconclusive: host frame control failed: ${describe(error)}`);
      });
      controls.push({ viewport: name, backgroundMs, kind: 'blank', fps });
      if (!Number.isFinite(fps) || fps < 20)
        throw new FrameControlError(`inconclusive: host frame starvation (control ${fps} fps)`);
    };
    const checkRenderedControl = async (
      viewport: { width: number; height: number },
      name: string,
      backgroundMs: number,
    ) => {
      const fps = await measureRenderedFrameRate(browser, viewport).catch((error: unknown) => {
        throw new FrameControlError(`inconclusive: host frame control failed: ${describe(error)}`);
      });
      controls.push({ viewport: name, backgroundMs, kind: 'rendered', fps });
      if (!Number.isFinite(fps) || fps < 20)
        throw new FrameControlError(`inconclusive: host frame starvation (rendered control ${fps} fps)`);
    };
    try {
      for (const { name, width, height } of VIEWPORTS) await checkFrameControl({ width, height }, name, null);
      samples = (
        await Promise.all(
          VIEWPORTS.map(async ({ name, width, height }): Promise<ResumeSample[]> => {
            const results: ResumeSample[] = [];
            const runViewport = async (): Promise<ResumeSample[]> => {
              let context: Awaited<ReturnType<typeof browser.newContext>>;
              try {
                context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
              } catch (error) {
                viewportErrors.push(error);
                return [];
              }
              let operationFailed = false;
              let operationError: unknown;
              let closeFailed = false;
              let closeError: unknown;
              try {
                await context.addCookies([
                  { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE!, url: app },
                ]);
                const page = await context.newPage();
                const requests = new Map<
                  object,
                  {
                    kind: string;
                    started: number;
                    ended?: number;
                    failed: boolean;
                    cancelled?: boolean;
                    httpFailed?: boolean;
                    failedAt?: number;
                  }
                >();
                page.on('request', (request) => {
                  const url = new URL(request.url());
                  const kind = url.searchParams.has('ogm-version')
                    ? 'deploy-check'
                    : url.pathname === '/api/v1/games'
                      ? 'games-fetch'
                      : request.resourceType() === 'image'
                        ? 'image'
                        : '';
                  if (kind) requests.set(request, { kind, started: Date.now(), failed: false });
                });
                page.on('response', (response) => {
                  const item = requests.get(response.request());
                  if (item && response.status() >= 400) {
                    item.failed = true;
                    item.httpFailed = true;
                    item.failedAt = Date.now();
                  }
                });
                page.on('requestfinished', (request) => {
                  const item = requests.get(request);
                  if (item) item.ended = Date.now();
                });
                page.on('requestfailed', (request) => {
                  const item = requests.get(request);
                  if (item) {
                    item.ended = Date.now();
                    item.failed = true;
                    item.cancelled = /^(net::ERR_ABORTED|Load request cancelled|cancelled|canceled)$/i.test(
                      request.failure()?.errorText ?? '',
                    );
                    item.failedAt = Date.now();
                  }
                });
                await page.goto(`${app}/all`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
                const selected = page
                  .locator('.games-screen [role="gridcell"][data-game-id]')
                  .filter({ has: page.locator('.games-spotlight') });
                const cell = page.locator('.games-screen [role="gridcell"][data-game-id]').first();
                await cell.waitFor({ state: 'visible', timeout: 60_000 });
                if (!(await selected.count())) {
                  try {
                    const tile = cell.locator('.game-tile');
                    const point = await boundedResume(
                      tile.evaluate(async (element) => {
                        const button = element as HTMLButtonElement;
                        const deadline = performance.now() + 10_000;
                        do {
                          const rect = button.getBoundingClientRect();
                          const x = rect.left + rect.width / 2;
                          const y = rect.top + rect.height / 2;
                          const hit = document.elementFromPoint(x, y);
                          const style = getComputedStyle(button);
                          if (
                            button.isConnected &&
                            !button.disabled &&
                            rect.width > 0 &&
                            rect.height > 0 &&
                            style.visibility === 'visible' &&
                            hit &&
                            button.contains(hit)
                          )
                            return { x, y };
                          await new Promise((done) => setTimeout(done, 100));
                        } while (performance.now() < deadline);
                        throw new Error('first game tile is not tappable');
                      }),
                      15_000,
                    );
                    await page.touchscreen.tap(point.x, point.y);
                  } catch (error) {
                    // A one-row library can select itself while the click is pending.
                    if (!(await selected.count())) throw error;
                  }
                }
                await selected.waitFor({ state: 'visible', timeout: 30_000 });
                const id = await selected.getAttribute('data-game-id');
                if (!id) throw new Error(`${name}: no game available`);
                for (const backgroundMs of [30_000, 300_000]) {
                  await page.evaluate(() => {
                    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
                    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
                    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
                  });
                  try {
                    await waitForBackground(
                      (ms) => page.waitForTimeout(ms),
                      () => checkFrameControl({ width, height }, name, backgroundMs),
                      backgroundMs,
                    );
                  } catch (error) {
                    if (error instanceof FrameControlError) {
                      results.push({
                        viewport: name,
                        backgroundMs,
                        elapsedMs: null,
                        controlInconclusive: true,
                        evidenceErrors: [`background control: ${describe(error)}`],
                      });
                    }
                    throw error;
                  }
                  let resourceStart: number;
                  try {
                    await boundedResume(
                      page.evaluate(() => {
                        document.documentElement.dataset.qaResumeDocument = 'original';
                      }),
                      5_000,
                    );
                    resourceStart = await boundedResume(
                      page.evaluate(() => performance.now()),
                      5_000,
                    );
                  } catch (error) {
                    const stopped = error instanceof BrowserStoppedError;
                    const message = `${stopped ? 'inconclusive: ' : ''}${name} resume setup failed: ${describe(error)}`;
                    results.push({
                      viewport: name,
                      backgroundMs,
                      elapsedMs: null,
                      controlInconclusive: stopped,
                      evidenceErrors: [message],
                    });
                    throw stopped ? new FrameControlError(message) : new Error(message);
                  }
                  const requestStart = Date.now();
                  const checkSampleControl = async () => {
                    try {
                      await checkRenderedControl({ width, height }, name, backgroundMs);
                    } catch (error) {
                      if (
                        [...requests.values()].some(
                          (item) =>
                            (item.failedAt ?? 0) >= requestStart &&
                            (item.httpFailed || (item.failed && !item.cancelled)) &&
                            (item.kind === 'games-fetch' || item.kind === 'deploy-check'),
                        )
                      ) {
                        viewportErrors.push(new Error(`${name}: request failed during resume`));
                      }
                      throw error;
                    }
                  };
                  let elapsedMs: number | null = null;
                  try {
                    elapsedMs = await boundedResume(page.evaluate(sampleResumeSelection, id), 5_000);
                  } catch (error) {
                    if (elsewhere) stopWithoutAnswer(name, error, browser); // else a missing selection
                  }
                  if (elapsedMs !== null) {
                    try {
                      if (
                        !(await boundedResume(selected.isVisible(), 5_000)) ||
                        (await boundedResume(
                          page.evaluate(() => document.documentElement.dataset.qaResumeDocument),
                          5_000,
                        )) !== 'original'
                      )
                        elapsedMs = null;
                    } catch (error) {
                      const stopped = error instanceof BrowserStoppedError;
                      const message = `${stopped ? 'inconclusive: ' : ''}${name} resume verification failed: ${describe(error)}`;
                      results.push({
                        viewport: name,
                        backgroundMs,
                        elapsedMs,
                        controlInconclusive: stopped,
                        evidenceErrors: [message],
                      });
                      throw stopped ? new FrameControlError(message) : new Error(message);
                    }
                  }
                  if (elapsedMs === null) {
                    const sample: ResumeSample = { viewport: name, backgroundMs, elapsedMs, evidenceErrors: [] };
                    sample.requests = [...requests.values()]
                      .filter((item) => item.ended === undefined || item.ended >= requestStart)
                      .map((item) => ({
                        kind: item.kind,
                        state: item.ended === undefined ? 'pending' : item.failed ? 'failed' : 'finished',
                        durationMs: (item.ended ?? Date.now()) - item.started,
                      }));
                    try {
                      sample.selection = await boundedResume(
                        page.evaluate((gameId) => {
                          const cell = [
                            ...document.querySelectorAll<HTMLElement>('.games-screen [role="gridcell"][data-game-id]'),
                          ].find((item) => item.dataset.gameId === gameId);
                          const spotlight = cell?.querySelector<HTMLElement>('.games-spotlight');
                          return {
                            cellPresent: Boolean(cell),
                            spotlightPresent: Boolean(spotlight),
                            spotlightHeight: spotlight ? spotlight.getBoundingClientRect().height : null,
                          };
                        }, id),
                        5_000,
                      );
                    } catch (error) {
                      sample.selection = null;
                      sample.evidenceErrors!.push(`selection: ${describe(error)}`);
                    }
                    try {
                      await boundedResume(
                        page.screenshot({ path: join(out, `${name}-${backgroundMs}.png`), timeout: 8_000 }),
                        10_000,
                      );
                    } catch (error) {
                      sample.evidenceErrors!.push(`screenshot: ${describe(error)}`);
                      if (error instanceof BrowserStoppedError || /timeout/i.test(describe(error))) {
                        sample.controlInconclusive = true;
                        viewportErrors.push(
                          new FrameControlError(`inconclusive: host screenshot unavailable: ${describe(error)}`),
                        );
                      }
                    }
                    results.push(sample);
                    try {
                      await checkSampleControl();
                    } catch (error) {
                      sample.controlInconclusive = true;
                      throw error;
                    }
                    break;
                  }
                  const sample: ResumeSample = { viewport: name, backgroundMs, elapsedMs };
                  results.push(sample);
                  const lateSample = elapsedMs >= 1_000;
                  if (lateSample) {
                    try {
                      await checkSampleControl();
                    } catch (error) {
                      sample.controlInconclusive = true;
                      throw error;
                    }
                  }
                  const observation = await boundedResume(
                    page.evaluate(
                      async (since) => ({
                        serviceWorkerControlled: Boolean(navigator.serviceWorker?.controller),
                        imagesPending: [...document.images].filter((image) => !image.complete).length,
                        imageDecodeMs: await Promise.all(
                          [...document.images]
                            .filter((image) => {
                              const box = image.getBoundingClientRect();
                              return (
                                image.complete && image.naturalWidth > 0 && box.bottom > 0 && box.top < innerHeight
                              );
                            })
                            .slice(0, 12)
                            .map(async (image) => {
                              const start = performance.now();
                              try {
                                await Promise.race([
                                  image.decode(),
                                  new Promise<never>((_, reject) =>
                                    setTimeout(() => reject(new Error('decode timeout')), 2_000),
                                  ),
                                ]);
                                return Math.round(performance.now() - start);
                              } catch {
                                return null;
                              }
                            }),
                        ),
                        resources: performance
                          .getEntriesByType('resource')
                          .filter((entry) => entry.startTime >= since)
                          .map((entry) => ({
                            kind: entry.name.includes('ogm-version=1')
                              ? 'deploy-check'
                              : entry.name.includes('/api/v1/games')
                                ? 'games-fetch'
                                : (entry as PerformanceResourceTiming).initiatorType === 'img'
                                  ? 'image'
                                  : 'other',
                            durationMs: Math.round(entry.duration),
                          })),
                      }),
                      resourceStart,
                    ),
                    8_000,
                  ).catch((error: unknown) => {
                    sample.evidenceErrors = [`observation: ${describe(error)}`];
                    return {};
                  });
                  const requestSamples = [...requests.values()]
                    .filter((item) => item.ended === undefined || item.ended >= requestStart)
                    .map((item) => ({
                      kind: item.kind,
                      state:
                        item.ended === undefined
                          ? ('pending' as const)
                          : item.failed
                            ? ('failed' as const)
                            : ('finished' as const),
                      durationMs: (item.ended ?? Date.now()) - item.started,
                    }));
                  Object.assign(sample, observation, { requests: requestSamples });
                  try {
                    await boundedResume(
                      page.screenshot({ path: join(out, `${name}-${backgroundMs}.png`), timeout: 8_000 }),
                      10_000,
                    );
                  } catch (error) {
                    (sample.evidenceErrors ??= []).push(`screenshot: ${describe(error)}`);
                  }
                  try {
                    const visible = await boundedResume(selected.isVisible(), 5_000);
                    const original =
                      (await boundedResume(
                        page.evaluate(() => document.documentElement.dataset.qaResumeDocument),
                        5_000,
                      )) === 'original';
                    const selection = await boundedResume(
                      page.evaluate((gameId) => {
                        const cell = [
                          ...document.querySelectorAll<HTMLElement>('.games-screen [role="gridcell"][data-game-id]'),
                        ].find((item) => item.dataset.gameId === gameId);
                        const finalSpotlight = cell?.querySelector<HTMLElement>('.games-spotlight');
                        let spotlightVisible = Boolean(finalSpotlight);
                        for (
                          let element: HTMLElement | null = finalSpotlight ?? null;
                          element;
                          element = element.parentElement
                        ) {
                          const style = getComputedStyle(element);
                          if (style.visibility !== 'visible' || Number(style.opacity) === 0) {
                            spotlightVisible = false;
                            break;
                          }
                        }
                        return {
                          cellPresent: Boolean(cell),
                          spotlightPresent: Boolean(finalSpotlight),
                          spotlightHeight: finalSpotlight ? finalSpotlight.getBoundingClientRect().height : null,
                          spotlightVisible,
                        };
                      }, id),
                      5_000,
                    );
                    if (!visible || !original || !selection.spotlightHeight || !selection.spotlightVisible) {
                      sample.elapsedMs = null;
                      sample.selection = selection;
                    }
                  } catch (error) {
                    (sample.evidenceErrors ??= []).push(`final selection: ${describe(error)}`);
                  }
                  if (sample.elapsedMs === null && !lateSample) {
                    try {
                      await checkSampleControl();
                    } catch (error) {
                      sample.controlInconclusive = true;
                      throw error;
                    }
                  }
                  if (sample.evidenceErrors?.length) {
                    if (
                      sample.elapsedMs === null &&
                      !lateSample &&
                      sample.evidenceErrors.some((entry) =>
                        /screenshot:.*timeout|Browser stopped responding/i.test(entry),
                      )
                    )
                      sample.controlInconclusive = true;
                    const message = `${name}: resume evidence unavailable: ${sample.evidenceErrors.join('; ')}`;
                    if (
                      sample.evidenceErrors.some((entry) =>
                        /screenshot:.*timeout|Browser stopped responding/i.test(entry),
                      )
                    )
                      viewportErrors.push(new FrameControlError(`inconclusive: host ${message}`));
                    else viewportErrors.push(new Error(message));
                  }
                }
              } catch (error) {
                operationFailed = true;
                operationError = error;
              } finally {
                try {
                  await boundedResume(context.close(), 8_000);
                } catch (error) {
                  closeFailed = true;
                  closeError = error;
                }
              }
              if (closeFailed) {
                const prefix = operationFailed ? `${describe(operationError)}; ` : '';
                const message = `${prefix}context close failed: ${describe(closeError)}`;
                if (operationError instanceof FrameControlError) viewportErrors.push(new FrameControlError(message));
                else if (!operationFailed && closeError instanceof BrowserStoppedError)
                  viewportErrors.push(new FrameControlError(`inconclusive: host ${message}`));
                else viewportErrors.push(new Error(message));
              } else if (operationFailed) viewportErrors.push(operationError);
              return results;
            };
            try {
              return await boundedResume(runViewport(), 480_000);
            } catch (error) {
              viewportErrors.push(
                new FrameControlError(`inconclusive: host ${name} viewport stopped responding: ${describe(error)}`),
              );
              return results;
            }
          }),
        )
      ).flat();
      const lost = Boolean(elsewhere) && !browser.isConnected();
      failures.push(...resumeFailures(lost ? withoutLostSamples(samples) : samples));
      const controlFailures: string[] = [];
      if (lost) controlFailures.push('inconclusive: the browser on the other computer ended');
      for (const reason of viewportErrors) {
        const target = reason instanceof FrameControlError || lost ? controlFailures : failures;
        const message =
          reason instanceof FrameControlError ? reason.message : `resume check failed: ${describe(reason)}`;
        if (!target.includes(message)) target.push(message);
      }
      inconclusive = failures.length === 0 && controlFailures.length > 0;
      failures.push(...controlFailures);
    } catch (error) {
      if (error instanceof FrameControlError) {
        inconclusive = true;
        failures.push(error.message);
      } else failures.push(`resume check failed: ${describe(error)}`);
    } finally {
      try {
        await boundedResume(browser.close(), 8_000);
      } catch (error) {
        if (failures.length === 0) inconclusive = true;
        failures.push(`browser close failed: ${describe(error)}`);
        if (error instanceof BrowserStoppedError) ctx.onTestTimeout?.(inconclusive ? EXIT.host : EXIT.failed);
      }
    }
    return report(samples, failures);
  },
};
