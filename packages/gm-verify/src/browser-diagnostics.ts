import type { BrowserContext, Frame, Page, Request } from 'playwright';

import { ConsoleCollector } from './console.js';
import { watchCspViolations } from './csp.js';
import { SOFTWARE_RENDERER } from './report.js';

export type CaptureDiagnosticsOptions = {
  /** Shared across viewports so one report counts each message once per occurrence. */
  console?: ConsoleCollector;
  /** Observe completed page requests from before navigation. */
  onRequestFinished?: (request: Request) => void;
  onRequest?: (request: Request) => void;
  onRequestFailed?: (request: Request) => void;
};

export async function watchCaptureDiagnostics(
  context: BrowserContext,
  options: CaptureDiagnosticsOptions,
  appOrigin?: string,
) {
  const collector = options.console ?? new ConsoleCollector();
  let failEarly: (error: Error) => void = () => {};
  const earlyError = new Promise<never>((_, reject) => {
    failEarly = reject;
  });
  // A CSP violation can arrive before navigation starts racing this promise.
  earlyError.catch(() => {});
  let ready = false;

  function reportPageError(text: string): void {
    collector.add('error', text);
    if (!ready) failEarly(new Error(`page failed before ready: ${text}`));
  }

  /* The games host's CSP blocks what a player's browser blocks; a capture that hides it proves nothing. */
  await watchCspViolations(context, reportPageError, appOrigin);

  return {
    collector,
    earlyError,
    watchRequests(page: Page): void {
      if (options.onRequest) page.on('request', options.onRequest);
      if (options.onRequestFinished) page.on('requestfinished', options.onRequestFinished);
      if (options.onRequestFailed) page.on('requestfailed', options.onRequestFailed);
    },
    watchPageMessages(page: Page, serviceWorkerBlocked: boolean): void {
      page.on('pageerror', (error) => reportPageError(error.message));
      page.on('console', (message) => {
        const type = message.type();
        /* The local-build route needs to see every request, so Playwright blocks service worker registration. */
        if (serviceWorkerBlocked && message.text() === 'Service Worker registration blocked by Playwright') return;
        if (type === 'error') collector.add('error', message.text());
        else if (type === 'warning') collector.add('warning', message.text());
      });
    },
    markReady(): void {
      ready = true;
    },
  };
}

export function isSoftware(renderer: string): boolean {
  return SOFTWARE_RENDERER.test(renderer);
}

/** The WebGL `UNMASKED_RENDERER_WEBGL` string available to the selected page or frame. */
export async function rendererString(target: Page | Frame): Promise<string> {
  return target.evaluate(() => {
    const gl = (document.createElement('canvas').getContext('webgl2') ??
      document.createElement('canvas').getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'no WebGL';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  });
}
