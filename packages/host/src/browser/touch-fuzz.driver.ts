import type { Browser, CDPSession, Page } from '@playwright/test';

import { installDomSteps, runDomChunk } from './touch-fuzz.dom.js';
import { BUTTONS, type ButtonName, type FuzzSequence, type FuzzStep, type LayoutName } from './touch-fuzz.generator.js';

export const SCREENS = {
  portrait: { width: 390, height: 844 },
  landscape: { width: 844, height: 390 },
} as const;

const ACTIONS = { move: 'stick', jump: 'button', use: 'button', run: 'button', attack: 'button' };
const DECLARED_BUTTONS = BUTTONS.map((action) => ({ action, icon: action, label: action, behavior: 'hold' }));

export const LAYOUT_INPUTS: Record<LayoutName, object> = {
  pairs: { actions: ACTIONS, touchGroups: { left: ['jump', 'use'], right: ['run', 'attack'] } },
  diamond: {
    actions: ACTIONS,
    controls: {
      gameplay: {
        layout: 'stick',
        stick: 'move',
        touchEvents: true,
        buttonLayout: 'diamond',
        buttons: DECLARED_BUTTONS,
      },
    },
  },
  dpad: {
    actions: ACTIONS,
    controls: {
      gameplay: { layout: 'dpad', stick: 'move', buttonLayout: 'diamond', buttons: DECLARED_BUTTONS },
    },
  },
};

export interface FuzzSession {
  page: Page;
  orientation: 'portrait' | 'landscape';
  nextPointerId: number;
  cdp?: CDPSession;
}

export interface HoldSnapshot {
  heldButtons: string[];
  heldAxes: string[];
  litDpad: number;
}

async function installFrameSpy(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { bridge } = window.__host.frame;
    const orig = bridge.send.bind(bridge);
    const transitions = { action: '', last: false, presses: 0, releases: 0 };
    (window as unknown as { __fuzzFrames: typeof transitions }).__fuzzFrames = transitions;
    bridge.send = ((type: string, payload: { actions?: Record<string, unknown> }) => {
      if (type === 'input.frame' && transitions.action) {
        const now = payload.actions?.[transitions.action] === true;
        if (now && !transitions.last) transitions.presses += 1;
        if (!now && transitions.last) transitions.releases += 1;
        transitions.last = now;
      }
      return orig(type as never, payload as never);
    }) as typeof bridge.send;
  });
}

async function installDomHelpers(page: Page): Promise<void> {
  await page.evaluate(() => {
    const btnEl = (name: string) => document.querySelector<HTMLElement>(`[data-action="${name}"]`)!;
    const centre = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, box };
    };
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const beside = (name: string, side: number) => {
      const el = btnEl(name);
      const { x, y, box } = centre(el);
      const pts: [number, number][] = [
        [x, clamp(box.bottom + 5, 2, window.innerHeight - 2)],
        [clamp(box.left - 5, 2, window.innerWidth - 2), y],
        [clamp(box.right + 5, 2, window.innerWidth - 2), y],
        [x, clamp(box.top - 5, 2, window.innerHeight - 2)],
      ];
      const others = ['jump', 'use', 'run', 'attack'].filter((o) => o !== name).map(btnEl);
      for (let k = 0; k < 4; k += 1) {
        const [cx, cy] = pts[(side + k) % 4]!;
        const hit = document.elementFromPoint(cx, cy) as HTMLElement | null;
        if (!hit || hit.dataset.ogmControlArea === undefined) continue;
        const dist = Math.hypot(cx - x, cy - y);
        if (others.every((other) => dist + 2 < Math.hypot(cx - centre(other).x, cy - centre(other).y)))
          return { x: cx, y: cy };
      }
      return { x, y };
    };
    const firePointer = (target: Element, type: string, pointerId: number, x: number, y: number) => {
      const dest = target.isConnected ? target : document.documentElement;
      dest.dispatchEvent(
        new PointerEvent(type, {
          pointerId,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    const fireTouch = (target: Element, type: string, count: number) => {
      const dest = target.isConnected ? target : document;
      const touchTarget = target.isConnected ? target : document.body;
      const touches = Array.from({ length: count }, (_, idx) => {
        try {
          return new Touch({ identifier: idx + 1, target: touchTarget, clientX: 0, clientY: 0 });
        } catch {
          return { identifier: idx + 1 } as unknown as Touch;
        }
      });
      let event: Event;
      try {
        event = new TouchEvent(type, { touches, bubbles: true, cancelable: true });
      } catch {
        event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: touches });
      }
      dest.dispatchEvent(event);
    };
    const snapshot = () => {
      const overlay = window.__host.frame.overlay as unknown as { actions: Record<string, unknown> };
      const heldButtons: string[] = [];
      const heldAxes: string[] = [];
      for (const [key, value] of Object.entries(overlay.actions)) {
        if (value === true) heldButtons.push(key);
        else if (typeof value === 'number' && value !== 0) heldAxes.push(`${key}=${value}`);
        else if (value && typeof value === 'object') {
          const vec = value as { x?: number; y?: number };
          if (vec.x || vec.y) heldAxes.push(`${key}=(${vec.x?.toFixed(2)},${vec.y?.toFixed(2)})`);
        }
      }
      heldButtons.sort();
      return { heldButtons, heldAxes, litDpad: document.querySelectorAll('[data-dpad] [data-pressed]').length };
    };
    (window as unknown as { __fuzzApi: unknown }).__fuzzApi = {
      btnEl,
      centre,
      beside,
      firePointer,
      fireTouch,
      snapshot,
    };
  });
}

export async function openFuzzSession(
  browser: Browser,
  baseURL: string | undefined,
  withCdp: boolean,
): Promise<FuzzSession> {
  const page = await browser.newPage({ baseURL, viewport: SCREENS.portrait, hasTouch: true });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.goto('/');
  /* Fingers on the bare harness page must not pinch-zoom it, which moves every later tap. */
  await page.addStyleTag({ content: '* { box-sizing: border-box; } html, body, iframe { touch-action: none; }' });
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    document.head.append(meta);
  });
  await page.waitForFunction(() => window.__host?.ready.length === 1);
  await installFrameSpy(page);
  await installDomHelpers(page);
  await installDomSteps(page);
  const cdp = withCdp ? await page.context().newCDPSession(page) : undefined;
  return { page, orientation: 'portrait', nextPointerId: 10, cdp };
}

export async function waitLayout(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 10)))),
  );
}

export async function prepareSequence(session: FuzzSession, seq: FuzzSequence): Promise<void> {
  const { page } = session;
  const turned = session.orientation !== seq.orientation;
  if (turned) {
    session.orientation = seq.orientation;
    await page.setViewportSize(SCREENS[seq.orientation]);
  }
  await page.evaluate(
    ([inputs, pointerBase]) => {
      Reflect.deleteProperty(document, 'hidden');
      const overlay = window.__host.frame.overlay;
      overlay.setEnabled(true);
      overlay.setOnScreenControls('show');
      overlay.setInputs(inputs as Parameters<typeof overlay.setInputs>[0], 'stick');
      overlay.setLayout('gameplay');
      overlay.noteTouchInput();
      (window as unknown as { __fuzzDom: unknown }).__fuzzDom = {
        pointerId: pointerBase,
        fingers: new Map(),
        menuOpen: false,
        inputs,
      };
    },
    [LAYOUT_INPUTS[seq.layout], session.nextPointerId] as const,
  );
  session.nextPointerId += 40;
  if (turned) await waitLayout(page);
}

export async function verifyDomInvariants(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    /* Longer than the 4 ms browsers give nested timers, so the product's cleanup has run. */
    const tick = () => new Promise<void>((done) => setTimeout(done, 10));
    await tick();
    interface FuzzApi {
      btnEl(name: string): HTMLElement;
      centre(el: HTMLElement): { x: number; y: number };
      firePointer(target: Element, type: string, id: number, x: number, y: number): void;
      fireTouch(target: Element, type: string, count: number): void;
      snapshot(): HoldSnapshot;
    }
    const api = (window as unknown as { __fuzzApi: FuzzApi }).__fuzzApi;
    const state = (
      window as unknown as {
        __fuzzDom: {
          pointerId: number;
          fingers: Map<
            number,
            {
              id: number;
              captured: Element;
              x: number;
              y: number;
              expectedButton: ButtonName | null;
              allowed?: ButtonName[];
              shared?: boolean;
            }
          >;
          unsure?: boolean;
        };
      }
    ).__fuzzDom;
    const frames = (
      window as unknown as { __fuzzFrames: { action: string; last: boolean; presses: number; releases: number } }
    ).__fuzzFrames;

    if (state.fingers.size === 1) {
      const remaining = [...state.fingers.values()][0]!;
      const snap = api.snapshot();
      let expected = remaining.expectedButton ? [remaining.expectedButton] : [];
      if (
        expected.length &&
        snap.heldButtons.length === 1 &&
        remaining.allowed?.includes(snap.heldButtons[0] as ButtonName)
      )
        expected = snap.heldButtons as ButtonName[];
      if (remaining.shared && snap.heldButtons.length === 0) expected = [];
      if (
        !state.unsure &&
        (snap.heldButtons.join(',') !== expected.join(',') || snap.heldAxes.length > 0 || snap.litDpad > 0)
      ) {
        return `still-down finger expected [${expected.join(',')}] but held buttons=[${snap.heldButtons.join(',')}] axes=[${snap.heldAxes.join(',')}] litDpad=${snap.litDpad}`;
      }
      state.fingers.clear();
      api.firePointer(remaining.captured, 'pointerup', remaining.id, remaining.x, remaining.y);
      api.fireTouch(remaining.captured, 'touchend', 0);
      await tick();
    }

    const idle = api.snapshot();
    if (idle.heldButtons.length > 0 || idle.heldAxes.length > 0 || idle.litDpad > 0) {
      return `no finger down, yet held buttons=[${idle.heldButtons.join(',')}] axes=[${idle.heldAxes.join(',')}] litDpad=${idle.litDpad}`;
    }

    for (const action of ['jump', 'use', 'run', 'attack'] as const) {
      const el = document.querySelector<HTMLElement>(`[data-action="${action}"]`);
      if (!el) return `button ${action} missing after sequence`;
      const { x, y } = api.centre(el);
      const target = document.elementFromPoint(x, y) ?? el;
      const id = ++state.pointerId;
      Object.assign(frames, { action, last: false, presses: 0, releases: 0 });
      api.firePointer(target, 'pointerdown', id, x, y);
      api.fireTouch(target, 'touchstart', 1);
      const down = api.snapshot();
      api.firePointer(target, 'pointerup', id, x, y);
      api.fireTouch(target, 'touchend', 0);
      frames.action = '';
      const up = api.snapshot();
      if (down.heldButtons.join(',') !== action || down.heldAxes.length > 0) {
        return `tap ${action}: on down held buttons=[${down.heldButtons.join(',')}] axes=[${down.heldAxes.join(',')}]`;
      }
      if (up.heldButtons.length > 0 || up.heldAxes.length > 0) {
        return `tap ${action}: after up held buttons=[${up.heldButtons.join(',')}] axes=[${up.heldAxes.join(',')}]`;
      }
      if (frames.presses !== 1 || frames.releases !== 1) {
        return `tap ${action}: expected 1 press & 1 release, got presses=${frames.presses} releases=${frames.releases}`;
      }
    }
    return null;
  });
}

export async function runDomSequence(session: FuzzSession, seq: FuzzSequence): Promise<string | null> {
  await prepareSequence(session, seq);
  let chunk: FuzzStep[] = [];
  for (const step of seq.steps) {
    if (step.kind === 'turn') {
      if (chunk.length > 0) {
        await runDomChunk(session.page, chunk, seq.layout);
        chunk = [];
      }
      session.orientation = session.orientation === 'portrait' ? 'landscape' : 'portrait';
      await session.page.setViewportSize(SCREENS[session.orientation]);
      await waitLayout(session.page);
      /* Known limit: the touch areas wait for a held button's lift, so after a turn a slide may keep the old button. */
      await session.page.evaluate(() => {
        const { fingers } = (
          window as unknown as {
            __fuzzDom: { fingers: Map<number, { expectedButton: string | null; allowed?: string[] }> };
          }
        ).__fuzzDom;
        for (const f of fingers.values()) if (f.expectedButton) (f.allowed ??= []).push(f.expectedButton);
      });
    } else {
      chunk.push(step);
    }
  }
  if (chunk.length > 0) await runDomChunk(session.page, chunk, seq.layout);
  return verifyDomInvariants(session.page);
}
