/* A miss this far beside a stick is still the controls', about half a face button. */
const STICK_MARGIN = 26;
/* Between two buttons of one cluster there is at most this much room. */
const CLUSTER_GAP = 52;
/* Controls this close to the side or bottom of the screen own everything out to it, a phone's safe inset included. */
const EDGE_REACH = 120;
/* Where a game reads its own touches, its picture may start right beside the controls (Blobs keeps 8px clear). */
const PICTURE_GAP = 8;
/* A game that takes touches on its picture gets every touch beyond this much past a drawn button. */
const OWN_TOUCH_MARGIN = 12;
/* A neighbour takes a sliding finger once it is this much nearer, so a finger resting between two never flickers. */
const SLIDE = 6;

type Box = { left: number; top: number; right: number; bottom: number };
export type Finger = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'clientX' | 'clientY'>;
type Cluster = { box: Box; size: number; buttons: HTMLElement[] };

const boxOf = (element: HTMLElement): Box => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};
const union = (a: Box, b: Box): Box => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
});
const near = (a: Box, b: Box, gap: number) =>
  a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
const distance = (element: HTMLElement, x: number, y: number) => {
  const box = boxOf(element);
  return Math.hypot(x - (box.left + box.right) / 2, y - (box.top + box.bottom) / 2);
};
const within = (area: HTMLElement, x: number, y: number) => {
  const box = boxOf(area);
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
};
/* A stick's zone takes its touches too. */
const CONTROL = '[data-action], [data-stick], [data-ogm-stick-zone]';
const drawn = (control: HTMLElement) =>
  control.style.visibility !== 'hidden' && control.getBoundingClientRect().width > 0;

/** Buttons that stand together, each cluster as big as its outline. */
function clusters(buttons: HTMLElement[]): Cluster[] {
  const found: Cluster[] = [];
  for (const button of buttons) {
    const box = boxOf(button);
    let cluster: Cluster = { box, size: box.right - box.left, buttons: [button] };
    for (let at; (at = found.findIndex((other) => near(cluster.box, other.box, CLUSTER_GAP))) >= 0;) {
      const [other] = found.splice(at, 1) as [Cluster];
      cluster = {
        box: union(other.box, cluster.box),
        size: Math.max(other.size, cluster.size),
        buttons: [...other.buttons, ...cluster.buttons],
      };
    }
    found.push(cluster);
  }
  return found;
}

/**
 * The touch areas of the on-screen controls. Everything around a cluster of buttons, gaps included and out to the side
 * and bottom of the screen, belongs to the nearest button, and a finger may slide from one button to the next. A miss
 * beside a stick does nothing. Either way it never reaches the game. The drawing does not change. A game that takes
 * touches on its picture (`touchEvents`) keeps everything but each button and a narrow rim around it.
 */
export class ControlAreas {
  private areas: HTMLElement[] = [];
  private found: Cluster[] = [];
  private readonly held = new Map<number, { control: HTMLElement; finger: Finger; at?: Finger }>();
  /* What each finger came down on. The browser sends it that finger's touch events until it lifts, even out of the page. */
  private readonly touched = new Map<number, HTMLElement>();
  private late = false;
  private sending = false;
  private fingers = 0;
  private readonly lifecycle = new AbortController();

  constructor(
    private readonly layer: HTMLElement,
    private readonly wanted: () => boolean,
    /** Whether the game gets its touches from the host, so its picture may lie under the controls. */
    private readonly hostTouches: () => boolean,
  ) {
    const { signal } = this.lifecycle;
    if (typeof ResizeObserver !== 'undefined') {
      /* After the other observers of a turned or resized screen have placed the buttons. */
      const observer = new ResizeObserver(() => setTimeout(() => signal.aborted || this.update()));
      observer.observe(layer);
      signal.addEventListener('abort', () => observer.disconnect());
    }
    layer.addEventListener('pointerdown', (event) => this.down(event), { signal });
    layer.addEventListener('pointermove', (event) => this.slide(event), { signal });
    const page = layer.ownerDocument;
    for (const type of ['pointerup', 'pointercancel'] as const)
      page.addEventListener(type, (event) => this.lift(event), { signal, capture: true });
    /* A call or another app: the lift may never arrive. */
    const background = () => {
      if (!page.hidden) return;
      this.fingers = 0;
      this.dropLost();
    };
    page.addEventListener('visibilitychange', background, { signal });
    for (const type of ['touchstart', 'touchend', 'touchcancel'] as const)
      page.addEventListener(
        type,
        (event) => {
          this.fingers = event.touches.length;
          /* After this touch's own pointer events, whichever the browser sends first. */
          setTimeout(() => signal.aborted || this.dropLost());
        },
        { signal, capture: true, passive: true },
      );
  }

  /** Lay the areas out for the controls now drawn. */
  update(): void {
    const show = !this.layer.hidden && this.wanted();
    /* A phone can lose a finger whose area goes away under it, so the areas wait until it lifts. */
    this.late = show && this.holdsButton();
    if (this.late) return;
    this.clear();
    if (!show) return;
    const hostTouches = this.hostTouches();
    const all = (selector: string) => [...this.layer.querySelectorAll<HTMLElement>(selector)].filter(drawn);
    const screen = boxOf(this.layer);
    if (hostTouches) {
      /* Its own buttons and menus may lie right under ours: each button keeps only a narrow rim, and no edge. */
      this.found = all('[data-action]').map((button) => ({ box: boxOf(button), size: 0, buttons: [button] }));
      for (const { box } of this.found) this.lay(screen, box, OWN_TOUCH_MARGIN, OWN_TOUCH_MARGIN, 0);
    } else {
      this.found = clusters(all('[data-action]'));
      for (const { box, size } of this.found) {
        const inward = screen.bottom - screen.top > screen.right - screen.left ? size : PICTURE_GAP;
        this.lay(screen, box, inward, PICTURE_GAP);
      }
    }
    /* Under the buttons' areas, so a button beside a stick keeps its own. */
    for (const stick of all('[data-stick]')) this.lay(screen, boxOf(stick), STICK_MARGIN, STICK_MARGIN);
  }

  /** A thumb rests on a stick all the time, so only a held button keeps the areas waiting. */
  private holdsButton(): boolean {
    return [...this.held.values()].some(({ control }) => control.dataset.action !== undefined);
  }

  private clear(): void {
    for (const area of this.areas) area.remove();
    this.areas = [];
    this.found = [];
  }

  /** Where a finger on a control is now. */
  finger(pointerId: number): Finger | undefined {
    const held = this.held.get(pointerId);
    return held && (held.at ?? held.finger);
  }

  /**
   * The controls are about to be replaced. A phone can lose a finger whose element goes away under it, so what the
   * given fingers came down on stays in the page, unseen and out of use, until they lift.
   */
  keepTouched(pointerIds: readonly number[]): void {
    const kept = pointerIds.flatMap((pointerId) => this.touched.get(pointerId) ?? []);
    for (const element of kept) {
      for (const name of Object.keys(element.dataset)) delete element.dataset[name];
      element.dataset.ogmTouched = '';
      element.setAttribute('aria-hidden', 'true');
      element.tabIndex = -1;
      element.style.setProperty('transition', 'none', 'important');
      element.style.setProperty('opacity', '0', 'important');
      /* Its parts take touches of their own, like the arms of the directional pad. */
      for (const part of [element, ...element.querySelectorAll<HTMLElement>('button')])
        part.style.setProperty('pointer-events', 'none', 'important');
    }
    this.areas = this.areas.filter((area) => !kept.includes(area));
  }

  /** A control of the new set goes on with a finger that is already down. */
  hand(finger: Finger, control: HTMLElement): void {
    this.held.set(finger.pointerId, { control, finger });
  }

  /** Forget every finger: the controls it held let go. */
  release(): void {
    this.held.clear();
  }

  dispose(): void {
    this.lifecycle.abort();
    this.clear();
  }

  private lay(screen: Box, box: Box, sides: number, above: number, reach = EDGE_REACH): void {
    const left = box.left - screen.left <= reach ? screen.left : box.left - sides;
    const right = screen.right - box.right <= reach ? screen.right : box.right + sides;
    const bottom = screen.bottom - box.bottom <= reach ? screen.bottom : box.bottom + above;
    const top = Math.max(screen.top, box.top - above);
    const area = this.layer.ownerDocument.createElement('div');
    area.dataset.ogmControlArea = '';
    Object.assign(area.style, {
      position: 'absolute',
      left: `${left - screen.left}px`,
      top: `${top - screen.top}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
      pointerEvents: 'auto',
      touchAction: 'none',
    });
    area.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
    /* Chromium moves a finger to the nearest element that takes clicks, such as the app's Menu, unless this one does. */
    if (this.hostTouches()) area.addEventListener('click', (event) => event.preventDefault());
    this.areas.push(area);
    /* Behind every control and stick zone, but in front of the surface that takes touches for the game. */
    const surface = this.layer.querySelector(':scope > [data-ogm-touch-surface]');
    if (surface) surface.after(area);
    else this.layer.prepend(area);
  }

  /** Whether a touch here belongs to the controls, and not to what the game shows. */
  own({ clientX, clientY }: PointerEvent): boolean {
    return this.areas.some((area) => within(area, clientX, clientY));
  }

  /** The buttons whose area is here. On a narrow screen two areas overlap, and the nearest button decides. */
  private clusterAt(x: number, y: number): Cluster | undefined {
    const near = (cluster: Cluster) => distance(this.nearest(cluster, x, y), x, y);
    return this.found.filter((_, index) => within(this.areas[index]!, x, y)).sort((a, b) => near(a) - near(b))[0];
  }

  /** A lift counts for the control that the finger holds, also when the browser sends it to where the finger came down. */
  private lift(event: PointerEvent): void {
    if (this.sending) return;
    const control = this.held.get(event.pointerId)?.control;
    this.held.delete(event.pointerId);
    this.forget(event.pointerId);
    if (control && !control.contains(event.target as Node)) this.send(event.type, control, event);
    if (this.late && !this.holdsButton()) this.update();
  }

  /** Controls can't be held by more fingers than there are on the screen: the oldest ones missed their lift. */
  private dropLost(): void {
    for (const [pointerId, { control }] of [...this.held].slice(0, Math.max(0, this.held.size - this.fingers))) {
      this.held.delete(pointerId);
      this.forget(pointerId);
      this.send('pointercancel', control, { pointerId, pointerType: 'touch', clientX: 0, clientY: 0 });
      /* A stick ignores a second finger, so the one that came down on it meanwhile takes it over now. */
      const next =
        control.dataset.action === undefined && [...this.held.values()].find((one) => one.control === control);
      if (next) this.send('pointerdown', control, next.finger);
    }
    if (this.late && !this.holdsButton()) this.update();
  }

  /** Done with what a finger came down on: after its own touch events, which still go there, unless it is `now`. */
  forget(pointerId: number, now = false): void {
    const element = this.touched.get(pointerId);
    this.touched.delete(pointerId);
    if (element?.dataset.ogmTouched === undefined || [...this.touched.values()].includes(element)) return;
    if (now) element.remove();
    else setTimeout(() => element.remove());
  }

  private nearest({ buttons }: Cluster, x: number, y: number): HTMLElement {
    return buttons.reduce((best, button) => (distance(button, x, y) < distance(best, x, y) ? button : best));
  }

  private down(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    const child = [...this.layer.children].find((element) => element.contains(target));
    if (!this.sending && child) this.touched.set(event.pointerId, child as HTMLElement);
    const control = target.closest<HTMLElement>(CONTROL);
    if (control) this.held.set(event.pointerId, { control, finger: event });
    if (target.dataset.ogmControlArea === undefined) return;
    event.preventDefault();
    const cluster = this.clusterAt(event.clientX, event.clientY);
    if (cluster) this.send('pointerdown', this.nearest(cluster, event.clientX, event.clientY), event);
  }

  /** A held button follows the finger to its neighbour. One that steers a stick keeps the finger, and so does a drift. */
  private slide(event: PointerEvent): void {
    const held = this.held.get(event.pointerId);
    const from = held?.control;
    if (held) held.at = event;
    /* A finger handed to a new control may still report to what it came down on. */
    if (from && !from.contains(event.target as Node)) return this.send('pointermove', from, event);
    const { clientX: x, clientY: y } = event;
    if (!from || from.dataset.dragStick !== undefined) return;
    const cluster = this.clusterAt(x, y);
    if (!cluster?.buttons.includes(from)) return;
    const to = this.nearest(cluster, x, y);
    if (to === from || to.hasAttribute('aria-disabled') || distance(from, x, y) - distance(to, x, y) < SLIDE) return;
    this.send('pointerup', from, event);
    this.send('pointerdown', to, event);
  }

  /** The button captures the pointer itself, so the finger's later events reach it on their own. */
  private send(type: string, control: HTMLElement, { pointerId, pointerType, clientX, clientY }: Finger): void {
    this.sending = true;
    control.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, clientX, clientY }),
    );
    this.sending = false;
  }
}
