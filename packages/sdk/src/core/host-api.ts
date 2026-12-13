import type {
  ActionFrame,
  ActionValue,
  GameToHost,
  GmTestHooks,
  HostApi,
  HostToGame,
  PlayerSettings,
  Viewport,
} from '@ogm/contracts';
import { textEntryOptionsSchema } from '@ogm/contracts/bridge';
import {
  controlGlyph,
  currentBackScreen,
  holdMenuInput,
  onBackScreen,
  setMenuControlLayout,
} from '../menu/host-frames.js';
import { SeededRng } from './rng.js';

/** The live bridge returns the sent envelope ID for requests which await a reply. */
export type SendEnvelope = (type: string, payload: unknown, replyTo?: string, id?: string) => unknown;

const TEXT_ENTRY_RETRY_MS = 2_000;

type ScoreRequest = 'score.submit' | 'score.query';
type ScoreReply = Extract<HostToGame, { t: 'score.result' }>['payload'];

const defaultViewport: Viewport = {
  w: 0,
  h: 0,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};

export class SdkHostApi implements HostApi {
  capabilities: ReadonlySet<string> = new Set();
  private currentViewport = defaultViewport;
  private hooks: GmTestHooks | undefined;
  private readonly backListeners = new Set<() => void>();
  private backEnabled = false;
  private backLabel: string | undefined;
  private readonly inputListeners = new Map<string, Set<(value: ActionValue) => void>>();
  private readonly settingsListeners = new Set<(settings: PlayerSettings) => void>();
  private currentSettings: PlayerSettings | undefined;
  private readonly viewportListeners = new Set<(viewport: Viewport) => void>();
  // Checkpoints delegate to the save machine so it can persist before transport.
  private saveHandler: (() => void) | undefined;
  private disposed = false;
  private textEntryRequest: { id: string; finish(value: string | null): void } | undefined;

  constructor(
    private readonly send: SendEnvelope,
    private readonly recordEvent: (kind: string, payload: unknown) => void,
    readonly rng: HostApi['rng'] = new SeededRng(),
    private readonly updateInputHold: () => void = () => undefined,
    readonly worker?: HostApi['worker'],
  ) {
    if (currentBackScreen()) this.sendBack();
  }

  private menuCovered = currentBackScreen() !== undefined;
  private readonly stopBackScreen = onBackScreen(() => {
    const covered = currentBackScreen() !== undefined;
    if (covered === this.menuCovered) return;
    this.menuCovered = covered;
    /* A screen the game already enabled Back for has nothing new to tell the host. */
    if (!this.backEnabled) this.sendBack();
  });

  private sendBack(): void {
    const enabled = this.backEnabled || currentBackScreen() !== undefined;
    this.send('host.back', {
      enabled,
      ...(this.backEnabled && this.backLabel ? { label: this.backLabel } : {}),
    });
  }

  dispose(): void {
    this.disposed = true;
    this.textEntryRequest?.finish(null);
    this.stopBackScreen();
    for (const settle of this.scoreAnswers.values()) settle();
    this.worker?.terminate();
  }

  readonly haptics: HostApi['haptics'] = {
    pulse: (pattern) => {
      if (this.capabilities.has('haptics')) this.send('haptics.pulse', { pattern });
    },
  };

  readonly input: HostApi['input'] = {
    on: (action, callback) => {
      const listeners = this.inputListeners.get(action) ?? new Set();
      listeners.add(callback);
      this.inputListeners.set(action, listeners);
      return () => listeners.delete(callback);
    },
  };

  readonly viewport: HostApi['viewport'] = {
    onChange: (callback) => {
      this.viewportListeners.add(callback);
      return () => this.viewportListeners.delete(callback);
    },
    current: () => this.currentViewport,
  };

  readonly events: HostApi['events'] = {
    emit: (kind, payload) => {
      this.recordEvent(kind, payload);
      if (this.capabilities.has('events') || this.capabilities.has(kind) || this.capabilities.has(`events.${kind}`)) {
        this.send('event', { kind, payload });
      }
      if (kind === 'checkpoint') this.saveHandler?.();
    },
  };

  readonly settings: HostApi['settings'] = {
    // The host sends settings once, right after ready; a game that subscribes later (after loading its assets) still gets them.
    onChange: (callback) => {
      this.settingsListeners.add(callback);
      if (this.currentSettings) callback(this.currentSettings);
      return () => this.settingsListeners.delete(callback);
    },
  };

  readonly controls: NonNullable<HostApi['controls']> = {
    set: ({ layout, badges, disabled }) => {
      setMenuControlLayout(layout);
      this.send('host.controls', {
        layout,
        ...(badges && { badges: shownCounts(badges) }),
        ...(disabled && {
          disabled: Object.fromEntries(
            Object.entries(disabled).filter(
              ([action, value]) => action.length >= 1 && action.length <= 32 && typeof value === 'boolean',
            ),
          ),
        }),
      });
    },
    glyph: controlGlyph,
  };

  readonly editor: NonNullable<HostApi['editor']> = {
    setPanels: (panels) => this.send('editor.panels.set', { panels }),
  };

  readonly back: NonNullable<HostApi['back']> = {
    set: (options) => {
      this.backEnabled = options.enabled;
      this.backLabel = options.label;
      this.sendBack();
    },
    on: (callback) => {
      this.backListeners.add(callback);
      return () => this.backListeners.delete(callback);
    },
  };

  dispatchBack(): void {
    if (this.textEntryActive) return;
    if (this.backEnabled && this.backListeners.size) for (const listener of [...this.backListeners]) listener();
    else {
      const screen = currentBackScreen();
      if (screen?.onBack) screen.onBack();
      else if (screen || this.backEnabled) this.send('host.root', {});
    }
  }

  readonly test: HostApi['test'] = {
    register: (hooks) => {
      this.hooks = hooks;
    },
  };

  setHostPauseVisible(visible: boolean): void {
    this.send('host.pause.visible', { visible });
  }

  requestPause(): void {
    if (this.textEntryActive) return;
    this.send('host.pause', {});
  }

  get textEntry(): HostApi['textEntry'] {
    return this.capabilities.has('host.textEntry') && !this.disposed ? this.textEntryApi : undefined;
  }

  get textEntryActive(): boolean {
    return this.textEntryRequest !== undefined;
  }

  private readonly textEntryApi: NonNullable<HostApi['textEntry']> = {
    open: (options) => {
      if (!this.textEntry || this.textEntryActive) return Promise.resolve(null);
      const request = textEntryOptionsSchema.safeParse(options);
      if (!request.success) return Promise.resolve(null);
      let id: unknown;
      try {
        id = this.send('host.textEntry.open', request.data);
      } catch {
        return Promise.resolve(null);
      }
      if (typeof id !== 'string') return Promise.resolve(null);
      const requestId = id;
      return new Promise((resolve) => {
        const releaseMenu = holdMenuInput();
        const gameDocument = globalThis.document;
        const releasePointerLock = () => {
          if (gameDocument?.pointerLockElement) gameDocument.exitPointerLock?.();
        };
        // Focus can move to the parent dialog while an existing or pending lock still belongs to the game.
        gameDocument?.addEventListener('pointerlockchange', releasePointerLock);
        releasePointerLock();
        // The peer can drop an envelope while rate limited. Retry the same request without timing out the player.
        const retry = setInterval(() => {
          try {
            this.send('host.textEntry.open', request.data, undefined, requestId);
          } catch {
            this.closeTextEntry(requestId, null);
          }
        }, TEXT_ENTRY_RETRY_MS);
        this.textEntryRequest = {
          id: requestId,
          finish: (value) => {
            clearInterval(retry);
            this.textEntryRequest = undefined;
            gameDocument?.removeEventListener('pointerlockchange', releasePointerLock);
            releaseMenu();
            this.updateInputHold();
            resolve(value);
          },
        };
        this.updateInputHold();
      });
    },
  };

  closeTextEntry(requestId: string, value: string | null): void {
    if (this.textEntryRequest?.id === requestId) this.textEntryRequest.finish(value);
  }

  private runOptionsAnswer: ((play: boolean) => void) | undefined;

  runOptions(options: { title: string; options: readonly string[] }): Promise<boolean> {
    const { title, options: ids } = options;
    /* The bridge drops a request outside its schema, which would hold the run forever: answer false instead. */
    const valid =
      title.length >= 1 &&
      title.length <= 80 &&
      ids.length >= 1 &&
      ids.length <= 8 &&
      ids.every((id) => id.length >= 1 && id.length <= 64);
    if (!valid || !this.capabilities.has('host.runOptions')) return Promise.resolve(false);
    /* A second request replaces the first sheet; the first caller hears that its run did not start. */
    this.runOptionsAnswer?.(false);
    return new Promise((resolve) => {
      this.runOptionsAnswer = resolve;
      this.send('host.runOptions', { title, options: [...ids] });
    });
  }

  closeRunOptions(play: boolean): void {
    const answer = this.runOptionsAnswer;
    this.runOptionsAnswer = undefined;
    answer?.(play);
  }

  private scoreSequence = 0;
  private readonly scoreAnswers = new Map<string, (reply?: ScoreReply) => void>();

  readonly scores: NonNullable<HostApi['scores']> = {
    submit: async (board, entry) => {
      const requestId = `s${++this.scoreSequence}`;
      const reply = await this.requestScore('score.submit', { ...entry, requestId, board });
      if (reply?.ok && reply.submit) return reply.submit;
      if (reply && !reply.ok) throw new Error(reply.error ?? 'Score submission failed');
      return { id: requestId, status: 'pending', personalBest: false };
    },
    best: async (board, scope) => {
      const requestId = `s${++this.scoreSequence}`;
      const reply = await this.requestScore('score.query', { requestId, kind: 'best', board, scope });
      return reply?.ok ? (reply.rows?.[0] ?? null) : null;
    },
    top: async (board, { scope, limit } = {}) => {
      const requestId = `s${++this.scoreSequence}`;
      const reply = await this.requestScore('score.query', { requestId, kind: 'top', board, scope, limit });
      return reply?.ok ? (reply.rows ?? []) : [];
    },
  };

  private requestScore<T extends ScoreRequest>(
    type: T,
    payload: Extract<GameToHost, { t: T }>['payload'] & { requestId: string },
  ): Promise<ScoreReply | undefined> {
    if (this.disposed || !this.capabilities.has('host.scores')) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(), 10_000);
      const settle = (reply?: ScoreReply) => {
        clearTimeout(timer);
        this.scoreAnswers.delete(payload.requestId);
        resolve(reply);
      };
      this.scoreAnswers.set(payload.requestId, settle);
      try {
        this.send(type, payload);
      } catch {
        settle();
      }
    });
  }

  resolveScoreResult(reply: ScoreReply): void {
    this.scoreAnswers.get(reply.requestId)?.(reply);
  }

  registeredHooks(): GmTestHooks | undefined {
    return this.hooks;
  }

  setCapabilities(capabilities: string[]): void {
    this.capabilities = new Set(capabilities);
  }

  setSaveHandler(handler: () => void): void {
    this.saveHandler = handler;
  }

  sendRawKey(payload: { code: string; down: boolean }): void {
    if (this.textEntryActive) return;
    this.send('input.rawKey', payload);
  }

  dispatchInput(frames: ActionFrame[]): void {
    for (const frame of frames) {
      for (const [action, value] of Object.entries(frame.actions)) {
        for (const listener of this.inputListeners.get(action) ?? []) listener(value);
      }
    }
  }

  updateViewport(viewport: Viewport): void {
    this.currentViewport = viewport;
    for (const listener of this.viewportListeners) listener(viewport);
  }

  updateSettings(settings: PlayerSettings): void {
    this.currentSettings = settings;
    for (const listener of this.settingsListeners) listener(settings);
  }
}

/** Whole counts from 0 to 999, the range the host draws; a count that is not a number is left off (#2395). */
function shownCounts(badges: Readonly<Record<string, number>>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [action, count] of Object.entries(badges)) {
    if (Number.isFinite(count)) counts[action] = Math.max(0, Math.min(999, Math.floor(count)));
  }
  return counts;
}
