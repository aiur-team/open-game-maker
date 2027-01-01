import type { Viewport } from '@ogm/contracts/game';
import type { Insets } from '@ogm/contracts/input';

type SafeStyle = Pick<CSSStyleDeclaration, 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft'> &
  Partial<Pick<CSSStyleDeclaration, 'getPropertyValue'>>;

export interface ViewportTrackerOptions {
  container: HTMLElement;
  send: (viewport: Viewport) => void;
  raf?: (callback: FrameRequestCallback) => number;
  cancelRaf?: (handle: number) => void;
  observe?: (element: Element, callback: () => void) => () => void;
  readStyle?: (element: Element) => SafeStyle;
  dpr?: () => number;
  visualViewport?: VisualViewport | null;
}

export class ViewportTracker {
  private readonly probe: HTMLDivElement;
  /** The room the editor leaves the game's HUD: `--game-hud-top`, `-right` and `-left` on the container, when set. */
  private readonly hudProbe: HTMLDivElement;
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly readStyle: (element: Element) => SafeStyle;
  private readonly dpr: () => number;
  private readonly visualViewport: VisualViewport | null;
  private readonly unobserve: () => void;
  private scheduled: number | undefined;
  private held = false;
  /** How much of the page was in view before the host's own field opened. */
  private uncovered: number | undefined;

  constructor(private readonly options: ViewportTrackerOptions) {
    this.raf = options.raf ?? window.requestAnimationFrame.bind(window);
    this.cancelRaf = options.cancelRaf ?? window.cancelAnimationFrame.bind(window);
    this.readStyle = options.readStyle ?? ((element) => getComputedStyle(element));
    this.dpr = options.dpr ?? (() => devicePixelRatio);
    this.visualViewport = options.visualViewport === undefined ? window.visualViewport : options.visualViewport;
    this.probe = document.createElement('div');
    /* The page can lay its own bars over the game: `--game-cover-top` and `--game-cover-bottom` on the container are how
       far they reach in from the safe area. */
    Object.assign(this.probe.style, {
      position: 'fixed',
      visibility: 'hidden',
      pointerEvents: 'none',
      paddingTop: 'calc(env(safe-area-inset-top, 0px) + var(--game-cover-top, 0px))',
      paddingRight: 'env(safe-area-inset-right)',
      paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + var(--game-cover-bottom, 0px))',
      paddingLeft: 'env(safe-area-inset-left)',
    });
    this.hudProbe = document.createElement('div');
    Object.assign(this.hudProbe.style, {
      position: 'fixed',
      visibility: 'hidden',
      pointerEvents: 'none',
      paddingTop: 'var(--game-hud-top, 0px)',
      paddingRight: 'var(--game-hud-right, 0px)',
      paddingLeft: 'var(--game-hud-left, 0px)',
    });
    options.container.append(this.probe, this.hudProbe);
    const observe = options.observe ?? this.defaultObserver;
    this.unobserve = observe(options.container, () => this.schedule());
    this.visualViewport?.addEventListener('resize', this.scheduleVisual);
    this.visualViewport?.addEventListener('scroll', this.scheduleVisual);
    this.schedule();
  }

  /** The host's own field is open. A phone's keyboard then covers the game, which keeps its size until that is gone. */
  hold(held: boolean): void {
    this.held = held;
    // The keyboard of the last field can still be there when the next one opens.
    if (held) this.uncovered ??= this.visualViewport?.height;
    else this.scheduleVisual();
  }

  sendNow(): void {
    const bounds = this.options.container.getBoundingClientRect();
    const safe = this.insets();
    const visual = this.uncovered === undefined ? this.visualViewport : undefined;
    // Installed phone apps can report visualViewport shorter by the safe-area inset; keep the full frame height.
    const width =
      visual?.width && bounds.width - visual.width > safe.left + safe.right
        ? Math.min(bounds.width, visual.width)
        : bounds.width;
    const height =
      visual?.height && bounds.height - visual.height > this.shortfall(safe)
        ? Math.min(bounds.height, visual.height)
        : bounds.height;
    const hud = this.hud();
    this.options.send({
      w: Math.max(0, Math.round(width)),
      h: Math.max(0, Math.round(height)),
      dpr: Math.max(0.01, this.dpr()),
      orientation: width >= height ? 'landscape' : 'portrait',
      safe,
      ...(hud ? { hud } : {}),
    });
  }

  dispose(): void {
    if (this.scheduled !== undefined) this.cancelRaf(this.scheduled);
    this.unobserve();
    this.visualViewport?.removeEventListener('resize', this.scheduleVisual);
    this.visualViewport?.removeEventListener('scroll', this.scheduleVisual);
    this.probe.remove();
    this.hudProbe.remove();
  }

  private readonly schedule = (): void => {
    if (this.scheduled !== undefined) return;
    this.scheduled = this.raf(() => {
      this.scheduled = undefined;
      this.sendNow();
    });
  };

  private readonly scheduleVisual = (): void => {
    if (this.uncovered !== undefined && (this.held || this.covered())) return;
    this.uncovered = undefined;
    this.schedule();
  };

  /** After a turn of the phone, the container tells how much there is to see. */
  private covered(): boolean {
    const { height } = this.options.container.getBoundingClientRect();
    const whole = Math.min(this.uncovered ?? 0, height - this.shortfall(this.insets()));
    return (this.visualViewport?.height ?? height) + 1 < whole;
  }

  /** By how much an installed app's visualViewport can be short with no keyboard. A phone that lies sideways has the
   * inset of its status bar at the sides. */
  private shortfall({ top, right, bottom, left }: Insets): number {
    return Math.max(top, left, right) + bottom;
  }

  private insets(): Insets {
    const style = this.readStyle(this.probe);
    return {
      top: this.pixels(style.paddingTop),
      right: this.pixels(style.paddingRight),
      bottom: this.pixels(style.paddingBottom),
      left: this.pixels(style.paddingLeft),
    };
  }

  private hud(): Insets | undefined {
    const style = this.readStyle(this.hudProbe);
    if (!style.getPropertyValue?.('--game-hud-top')) return undefined;
    const [top, right, left] = [style.paddingTop, style.paddingRight, style.paddingLeft].map((value) =>
      this.pixels(value),
    );
    return { top: top!, right: right!, bottom: 0, left: left! };
  }

  private readonly defaultObserver = (element: Element, callback: () => void): (() => void) => {
    if (typeof ResizeObserver === 'undefined') return () => undefined;
    const observer = new ResizeObserver(callback);
    observer.observe(element);
    /* Its padding is the insets, which can change while the container stays as it is. */
    observer.observe(this.probe, { box: 'border-box' });
    observer.observe(this.hudProbe, { box: 'border-box' });
    return () => observer.disconnect();
  };

  private pixels(value: string): number {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
}
