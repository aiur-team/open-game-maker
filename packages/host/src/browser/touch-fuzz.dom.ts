import type { Page } from '@playwright/test';

import type { ButtonName, FuzzStep, LayoutName } from './touch-fuzz.generator.js';

/* The synthetic driver's steps, run inside the page. */

interface DomFinger {
  id: number;
  origin: Element;
  captured: Element;
  x: number;
  y: number;
  expectedButton: ButtonName | null;
  allowed?: ButtonName[];
  shared?: boolean;
}

interface FuzzApi {
  btnEl(name: string): HTMLElement;
  centre(el: HTMLElement): { x: number; y: number };
  beside(name: string, side: number): { x: number; y: number };
  firePointer(target: Element, type: string, id: number, x: number, y: number): void;
  fireTouch(target: Element, type: string, count: number): void;
}

interface DomContext {
  api: FuzzApi;
  state: {
    pointerId: number;
    fingers: Map<number, DomFinger>;
    menuOpen: boolean;
    inputs: object;
    unsure?: boolean;
  };
  overlay: Window['__host']['frame']['overlay'];
  layout: LayoutName;
}

/* `any`: each handler is registered only for the kinds whose fields it reads. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (step: any, context: DomContext) => void;
type StepWindow = Window & { __fuzzSteps: Record<string, Handler> };

async function installFingerSteps(page: Page): Promise<void> {
  await page.evaluate(() => {
    const steps = ((window as unknown as StepWindow).__fuzzSteps ??= {});
    const on = (kinds: string[], handler: Handler) => kinds.forEach((kind) => (steps[kind] = handler));
    const sameCluster = (layout: LayoutName, a: ButtonName, b: ButtonName) =>
      /* The diamond's game takes touches, so each of its buttons stands alone and a slide keeps the first. */
      layout === 'diamond'
        ? false
        : layout === 'dpad'
          ? a !== b
          : (a === 'jump' && b === 'use') ||
            (a === 'use' && b === 'jump') ||
            (a === 'run' && b === 'attack') ||
            (a === 'attack' && b === 'run');
    /* A button belongs to one finger: once two have been on it, either may be left holding nothing. */
    const share = (fingers: Map<number, DomFinger>, finger: DomFinger) => {
      const others = [...fingers.values()].filter((f) => f !== finger && f.expectedButton === finger.expectedButton);
      finger.shared = finger.expectedButton !== null && others.length > 0;
      for (const other of finger.shared ? others : []) other.shared = true;
    };
    on(['down-button', 'down-beside'], (step, { api, state }) => {
      const id = ++state.pointerId;
      const pt = step.kind === 'down-button' ? api.centre(api.btnEl(step.button)) : api.beside(step.button, step.side);
      const origin = document.elementFromPoint(pt.x, pt.y) ?? document.documentElement;
      const held = !state.menuOpen;
      state.fingers.set(step.finger, {
        id,
        origin,
        captured: held ? api.btnEl(step.button) : origin,
        x: pt.x,
        y: pt.y,
        expectedButton: held ? step.button : null,
      });
      share(state.fingers, state.fingers.get(step.finger)!);
      api.firePointer(origin, 'pointerdown', id, pt.x, pt.y);
      api.fireTouch(origin, 'touchstart', state.fingers.size);
    });
    on(['down-control'], (step, { api, state, layout }) => {
      const id = ++state.pointerId;
      const control = document.querySelector<HTMLElement>(layout === 'dpad' ? '[data-dpad]' : '[data-stick]')!;
      const { x, y } = api.centre(control);
      const [dx, dy] = [Math.cos((step.angle * Math.PI) / 180) * 40, Math.sin((step.angle * Math.PI) / 180) * 40];
      const [sx, sy] = layout === 'dpad' ? [x + dx, y + dy] : [x, y];
      const origin = document.elementFromPoint(sx, sy) ?? document.documentElement;
      const f: DomFinger = {
        id,
        origin,
        captured: state.menuOpen ? origin : control,
        x: sx,
        y: sy,
        expectedButton: null,
      };
      state.fingers.set(step.finger, f);
      api.firePointer(origin, 'pointerdown', id, sx, sy);
      api.fireTouch(origin, 'touchstart', state.fingers.size);
      if (layout === 'diamond') {
        [f.x, f.y] = [x + dx, y + dy];
        api.firePointer(f.captured, 'pointermove', id, f.x, f.y);
      }
    });
    on(['slide-button'], (step, { api, state, layout }) => {
      const f = state.fingers.get(step.finger);
      if (!f) return;
      const btn = api.btnEl(step.button);
      const { x, y } = api.centre(btn);
      [f.x, f.y] = [x, y];
      api.firePointer(f.captured, 'pointermove', f.id, x, y);
      if (!state.menuOpen && f.expectedButton && sameCluster(layout, f.expectedButton, step.button)) {
        f.expectedButton = step.button;
        f.allowed?.push(step.button);
        f.captured = btn;
        share(state.fingers, f);
      }
    });
    on(['move-control'], (step, { api, state, layout }) => {
      const f = state.fingers.get(step.finger);
      if (!f) return;
      const { x, y } = api.centre(
        document.querySelector<HTMLElement>(layout === 'dpad' ? '[data-dpad]' : '[data-stick]')!,
      );
      [f.x, f.y] = [x + Math.cos((step.angle * Math.PI) / 180) * 40, y + Math.sin((step.angle * Math.PI) / 180) * 40];
      api.firePointer(f.captured, 'pointermove', f.id, f.x, f.y);
    });
    on(['move-outside'], (step, { api, state }) => {
      const f = state.fingers.get(step.finger);
      if (!f) return;
      [f.x, f.y] = [-20, window.innerHeight + 40];
      api.firePointer(f.captured, 'pointermove', f.id, f.x, f.y);
    });
  });
}

async function installEndSteps(page: Page): Promise<void> {
  await page.evaluate(() => {
    const steps = ((window as unknown as StepWindow).__fuzzSteps ??= {});
    const on = (kinds: string[], handler: Handler) => kinds.forEach((kind) => (steps[kind] = handler));
    const clearExpected = (fingers: Map<number, DomFinger>) => {
      for (const f of fingers.values()) {
        f.expectedButton = null;
        delete f.allowed;
      }
    };
    on(['lift', 'lift-outside'], (step, { api, state }) => {
      const f = state.fingers.get(step.finger);
      if (!f) return;
      state.fingers.delete(step.finger);
      if (step.kind === 'lift-outside') {
        [f.x, f.y] = [-20, window.innerHeight + 40];
        api.firePointer(f.captured, 'pointermove', f.id, f.x, f.y);
      }
      const dest =
        step.delivery === 'origin' ? f.origin : step.delivery === 'outside' ? document.documentElement : f.captured;
      api.firePointer(dest, 'pointerup', f.id, f.x, f.y);
      api.fireTouch(dest, 'touchend', state.fingers.size);
    });
    on(['cancel'], (step, { api, state }) => {
      const f = state.fingers.get(step.finger);
      if (!f) return;
      state.fingers.delete(step.finger);
      api.firePointer(f.captured, 'pointercancel', f.id, f.x, f.y);
      api.fireTouch(f.captured, 'touchcancel', state.fingers.size);
    });
    on(['lost-lift'], (step, { api, state }) => {
      state.fingers.delete(step.finger);
      /* Known limit: the product drops the oldest control, not the lost one, so with other fingers down what is
         held is unknown until they all lift. */
      if (state.fingers.size > 0) state.unsure = true;
      if (step.mode === 'touchend-only') api.fireTouch(document.documentElement, 'touchend', state.fingers.size);
    });
    on(['menu-open'], (step, { state, overlay }) => {
      state.menuOpen = true;
      clearExpected(state.fingers);
      overlay.setEnabled(false);
    });
    on(['menu-close'], (step, { state, overlay }) => {
      state.menuOpen = false;
      overlay.setEnabled(true);
    });
    on(['background'], (step, { state }) => {
      clearExpected(state.fingers);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    on(['redraw'], (step, { state, overlay }) => {
      if (step.mode === 'areas') (overlay as unknown as { refreshVisibility(): void }).refreshVisibility();
      else {
        clearExpected(state.fingers);
        overlay.setInputs(state.inputs as Parameters<typeof overlay.setInputs>[0], 'stick');
        overlay.setLayout('gameplay');
        overlay.noteTouchInput();
      }
    });
    on(['tap-empty'], (step, { api, state }) => {
      const id = ++state.pointerId;
      const [x, y] = [Math.round(window.innerWidth / 2), 40];
      const target = document.elementFromPoint(x, y) ?? document.documentElement;
      api.firePointer(target, 'pointerdown', id, x, y);
      api.fireTouch(target, 'touchstart', state.fingers.size + 1);
      api.firePointer(target, 'pointerup', id, x, y);
      api.fireTouch(target, 'touchend', state.fingers.size);
    });
  });
}

export async function installDomSteps(page: Page): Promise<void> {
  await installFingerSteps(page);
  await installEndSteps(page);
}

export async function runDomChunk(page: Page, steps: FuzzStep[], layout: LayoutName): Promise<void> {
  await page.evaluate(
    async ([steps, layout]) => {
      const fuzz = window as unknown as StepWindow & { __fuzzApi: FuzzApi; __fuzzDom: DomContext['state'] };
      const context = { api: fuzz.__fuzzApi, state: fuzz.__fuzzDom, overlay: window.__host.frame.overlay, layout };
      for (const step of steps) {
        /* Real input events are separate tasks, so the product's deferred cleanup runs between them. */
        await new Promise<void>((done) => setTimeout(done, 0));
        fuzz.__fuzzSteps[step.kind]!(step, context);
      }
    },
    [steps, layout] as const,
  );
}
