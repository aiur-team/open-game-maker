import { BUTTONS, type ButtonName, type FuzzSequence, type FuzzStep, type LayoutName } from './touch-fuzz.generator.js';
import {
  LAYOUT_INPUTS,
  prepareSequence,
  SCREENS,
  waitLayout,
  type FuzzSession,
  type HoldSnapshot,
} from './touch-fuzz.driver.js';

interface CdpFinger {
  id: number;
  x: number;
  y: number;
  expectedButton: ButtonName | null;
  /* Known limit: the touch areas wait for a held button's lift, so after a turn a slide may keep the old button. */
  allowed?: ButtonName[];
  /* A button belongs to one finger: once two have been on it, either may be left holding nothing. */
  shared?: boolean;
}

type Pt = { x: number; y: number };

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

async function pointFor(
  session: FuzzSession,
  kind: 'button' | 'beside' | 'control',
  layout: LayoutName,
  button?: ButtonName,
  arg = 0,
): Promise<Pt> {
  return session.page.evaluate(
    ([kind, layout, button, arg]) => {
      interface FuzzApi {
        btnEl(name: string): HTMLElement;
        centre(el: HTMLElement): Pt;
        beside(name: string, side: number): Pt;
      }
      const api = (window as unknown as { __fuzzApi: FuzzApi }).__fuzzApi;
      if (kind === 'button') return api.centre(api.btnEl(button!));
      if (kind === 'beside') return api.beside(button!, arg);
      const control = document.querySelector<HTMLElement>(layout === 'dpad' ? '[data-dpad]' : '[data-stick]')!;
      const { x, y } = api.centre(control);
      const rad = (arg * Math.PI) / 180;
      return layout === 'dpad' ? { x: x + Math.cos(rad) * 40, y: y + Math.sin(rad) * 40 } : { x, y };
    },
    [kind, layout, button, arg] as const,
  );
}

async function readSnapshot(session: FuzzSession): Promise<HoldSnapshot> {
  return session.page.evaluate(() => {
    const api = (window as unknown as { __fuzzApi: { snapshot(): HoldSnapshot } }).__fuzzApi;
    return api.snapshot();
  });
}

async function verifyCdpTaps(session: FuzzSession): Promise<string | null> {
  const cdp = session.cdp!;
  for (const action of BUTTONS) {
    const pt = await pointFor(session, 'button', 'pairs', action);
    await session.page.evaluate((name) => {
      const frames = (
        window as unknown as { __fuzzFrames: { action: string; last: boolean; presses: number; releases: number } }
      ).__fuzzFrames;
      Object.assign(frames, { action: name, last: false, presses: 0, releases: 0 });
    }, action);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: pt.x, y: pt.y }] });
    const down = await readSnapshot(session);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const up = await readSnapshot(session);
    const counts = await session.page.evaluate(() => {
      const frames = (window as unknown as { __fuzzFrames: { action: string; presses: number; releases: number } })
        .__fuzzFrames;
      frames.action = '';
      return { presses: frames.presses, releases: frames.releases };
    });
    if (down.heldButtons.join(',') !== action || down.heldAxes.length > 0) {
      return `cdp tap ${action}: on down held buttons=[${down.heldButtons.join(',')}] axes=[${down.heldAxes.join(',')}]`;
    }
    if (up.heldButtons.length > 0 || up.heldAxes.length > 0) {
      return `cdp tap ${action}: after up held buttons=[${up.heldButtons.join(',')}] axes=[${up.heldAxes.join(',')}]`;
    }
    if (counts.presses !== 1 || counts.releases !== 1) {
      return `cdp tap ${action}: expected 1 press & 1 release, got presses=${counts.presses} releases=${counts.releases}`;
    }
  }
  return null;
}

function share(active: Map<number, CdpFinger>, finger: CdpFinger): void {
  const others = [...active.values()].filter((f) => f !== finger && f.expectedButton === finger.expectedButton);
  finger.shared = finger.expectedButton !== null && others.length > 0;
  for (const other of finger.shared ? others : []) other.shared = true;
}

interface CdpRun {
  session: FuzzSession;
  layout: LayoutName;
  active: Map<number, CdpFinger>;
  menuOpen: boolean;
}

const points = (active: CdpRun['active']) => [...active.values()].map(({ id, x, y }) => ({ id, x, y }));

async function applyFingerStep({ session, layout, active, menuOpen }: CdpRun, step: FuzzStep): Promise<void> {
  const cdp = session.cdp!;
  if (step.kind === 'down-button' || step.kind === 'down-beside') {
    const pt = await pointFor(
      session,
      step.kind === 'down-button' ? 'button' : 'beside',
      layout,
      step.button,
      step.kind === 'down-beside' ? step.side : 0,
    );
    active.set(step.finger, {
      id: step.finger + 1,
      x: pt.x,
      y: pt.y,
      expectedButton: menuOpen ? null : step.button,
    });
    share(active, active.get(step.finger)!);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(active) });
  } else if (step.kind === 'down-control') {
    const pt = await pointFor(session, 'control', layout, undefined, step.angle);
    const f: CdpFinger = { id: step.finger + 1, x: pt.x, y: pt.y, expectedButton: null };
    active.set(step.finger, f);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(active) });
    if (layout === 'diamond') {
      const rad = (step.angle * Math.PI) / 180;
      f.x += Math.cos(rad) * 40;
      f.y += Math.sin(rad) * 40;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(active) });
    }
  } else if (step.kind === 'slide-button') {
    const f = active.get(step.finger);
    if (!f) return;
    const pt = await pointFor(session, 'button', layout, step.button);
    f.x = pt.x;
    f.y = pt.y;
    if (!menuOpen && f.expectedButton && sameCluster(layout, f.expectedButton, step.button)) {
      f.expectedButton = step.button;
      f.allowed?.push(step.button);
      share(active, f);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(active) });
  } else if (step.kind === 'move-control') {
    const f = active.get(step.finger);
    if (!f) return;
    const pt = await pointFor(session, 'control', layout, undefined, step.angle);
    const rad = (step.angle * Math.PI) / 180;
    f.x = layout === 'dpad' ? pt.x : pt.x + Math.cos(rad) * 40;
    f.y = layout === 'dpad' ? pt.y : pt.y + Math.sin(rad) * 40;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(active) });
  } else if (step.kind === 'move-outside') {
    const f = active.get(step.finger);
    if (!f) return;
    f.x = -20;
    f.y = SCREENS[session.orientation].height + 40;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(active) });
  }
}

async function applyLiftStep({ session, active }: CdpRun, step: FuzzStep): Promise<void> {
  const cdp = session.cdp!;
  if (step.kind === 'lift' || step.kind === 'lift-outside' || step.kind === 'lost-lift') {
    const f = active.get(step.finger);
    if (!f) return;
    if (step.kind === 'lift-outside') {
      f.x = -20;
      f.y = SCREENS[session.orientation].height + 40;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(active) });
    }
    active.delete(step.finger);
    /* CDP touchEnd takes the touch point(s) being lifted, not the ones remaining on screen. */
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ id: f.id, x: f.x, y: f.y }],
    });
  } else if (step.kind === 'cancel') {
    if (active.size === 0) return;
    active.clear();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  }
}

async function applyPageStep(run: CdpRun, step: FuzzStep): Promise<void> {
  const { session, layout, active } = run;
  const clearExpected = () => {
    for (const f of active.values()) {
      f.expectedButton = null;
      delete f.allowed;
    }
  };

  if (step.kind === 'turn') {
    session.orientation = session.orientation === 'portrait' ? 'landscape' : 'portrait';
    await session.page.setViewportSize(SCREENS[session.orientation]);
    await waitLayout(session.page);
    for (const f of active.values()) if (f.expectedButton) (f.allowed ??= []).push(f.expectedButton);
  } else if (step.kind === 'menu-open') {
    run.menuOpen = true;
    clearExpected();
    await session.page.evaluate(() => window.__host.frame.overlay.setEnabled(false));
  } else if (step.kind === 'menu-close') {
    run.menuOpen = false;
    await session.page.evaluate(() => window.__host.frame.overlay.setEnabled(true));
  } else if (step.kind === 'background') {
    clearExpected();
    await session.page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
  } else if (step.kind === 'redraw') {
    if (step.mode === 'areas') {
      await session.page.evaluate(() =>
        (window.__host.frame.overlay as unknown as { refreshVisibility(): void }).refreshVisibility(),
      );
    } else {
      clearExpected();
      await session.page.evaluate((inputs) => {
        const overlay = window.__host.frame.overlay;
        overlay.setInputs(inputs as Parameters<typeof overlay.setInputs>[0], 'stick');
        overlay.setLayout('gameplay');
        overlay.noteTouchInput();
      }, LAYOUT_INPUTS[layout]);
    }
  }
}

async function applyCdpStep(run: CdpRun, step: FuzzStep): Promise<void> {
  await applyFingerStep(run, step);
  await applyLiftStep(run, step);
  await applyPageStep(run, step);
}

export async function runCdpSequence(session: FuzzSession, seq: FuzzSequence): Promise<string | null> {
  const cdp = session.cdp!;
  await prepareSequence(session, seq);
  const active = new Map<number, CdpFinger>();
  const run: CdpRun = { session, layout: seq.layout, active, menuOpen: false };
  try {
    for (const step of seq.steps) await applyCdpStep(run, step);
    if (active.size === 1) {
      const remaining = [...active.values()][0]!;
      const snap = await readSnapshot(session);
      let expected = remaining.expectedButton ? [remaining.expectedButton] : [];
      if (
        expected.length &&
        snap.heldButtons.length === 1 &&
        remaining.allowed?.includes(snap.heldButtons[0] as ButtonName)
      )
        expected = snap.heldButtons as ButtonName[];
      if (remaining.shared && snap.heldButtons.length === 0) expected = [];
      if (snap.heldButtons.join(',') !== expected.join(',') || snap.heldAxes.length > 0 || snap.litDpad > 0) {
        return `cdp still-down finger expected [${expected.join(',')}] but held buttons=[${snap.heldButtons.join(',')}] axes=[${snap.heldAxes.join(',')}] litDpad=${snap.litDpad}`;
      }
      active.clear();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await session.page.evaluate(() => new Promise<void>((done) => setTimeout(done, 10)));
    const idle = await readSnapshot(session);
    if (idle.heldButtons.length > 0 || idle.heldAxes.length > 0 || idle.litDpad > 0) {
      return `cdp no finger down, yet held buttons=[${idle.heldButtons.join(',')}] axes=[${idle.heldAxes.join(',')}] litDpad=${idle.litDpad}`;
    }
    return verifyCdpTaps(session);
  } finally {
    if (active.size > 0) {
      active.clear();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => undefined);
    }
  }
}
