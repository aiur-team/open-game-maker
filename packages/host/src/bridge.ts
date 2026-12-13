import {
  SDK_PROTOCOL,
  gameHelloSchema,
  gameToHostSchema,
  hostToGameSchema,
  type Envelope,
  type GameToHost,
  type HostToGame,
} from '@ogm/contracts/bridge';
import { SceneDocSchema, type SceneDoc } from '@ogm/contracts/browser';
import {
  BridgeError,
  openHostBridge,
  type Bridge,
  type HostBridgeOptions as TransportOptions,
} from '@ogm/iframe-bridge';

export type Role = 'owner' | 'editor' | 'player' | 'watcher';
export type HostFailure = { code: string; message: string };
export type ReadyPayload = Extract<GameToHost, { t: 'ready' }>['payload'];

type HostType = Exclude<HostToGame['t'], 'hello'>;
type GameType = GameToHost['t'];
type HostPayload<T extends HostType> = Extract<HostToGame, { t: T }>['payload'];
type GamePayload<T extends GameType> = Extract<GameToHost, { t: T }>['payload'];
type TransportFactory = (iframe: HTMLIFrameElement, options: TransportOptions) => Bridge;

let nextMessageId = 0;

export interface HostBridgeOptions {
  iframe: HTMLIFrameElement;
  origin: string;
  opaqueOrigin?: boolean;
  hello: Extract<HostToGame, { t: 'hello' }>['payload'];
  role: () => Role;
  readyTimeoutMs?: number;
  requestTimeoutMs?: number;
  monitorIntervalMs?: number;
  now?: () => number;
  onFatal?: (failure: HostFailure) => void;
  transportFactory?: TransportFactory;
}

export function canApply(role: Role): boolean {
  return role === 'owner' || role === 'editor';
}

function isEditorMutation(type: string): boolean {
  return [
    'design.apply',
    'hd2d.apply',
    'mode.set',
    'editor.action',
    'editor.arena',
    'mode:edit',
    'mode:play',
    'scene.apply',
  ].includes(type);
}

function parseInbound(raw: unknown): Envelope<string, unknown> | null {
  const message = gameToHostSchema.safeParse(raw);
  if (message.success) return message.data;
  const hello = gameHelloSchema.safeParse(raw);
  return hello.success ? hello.data : null;
}

export class HostBridge {
  readonly whenReady: Promise<ReadyPayload>;

  private readonly transport: Bridge;
  private readonly handlers = new Map<string, Set<(payload: unknown) => void>>();
  private readonly errors = new Set<(failure: HostFailure) => void>();
  private readonly queued: HostToGame[] = [];
  private readonly recentDrops: number[] = [];
  private readonly now: () => number;
  private resolveReady!: (payload: ReadyPayload) => void;
  private rejectReady!: (error: Error) => void;
  private readyPayload: ReadyPayload | undefined;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  private monitorTimer: ReturnType<typeof setInterval> | undefined;
  private observedDrops = 0;
  private closed = false;

  constructor(private readonly options: HostBridgeOptions) {
    this.now = options.now ?? (() => performance.now());
    this.whenReady = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // Consumers may choose the event API instead of awaiting readiness. Keep a
    // later close from becoming an unhandled rejection in that valid usage.
    void this.whenReady.catch(() => undefined);
    const hello: Extract<HostToGame, { t: 'hello' }> = {
      v: 1,
      id: this.nextId(),
      t: 'hello',
      payload: options.hello,
    };
    const factory = options.transportFactory ?? openHostBridge;
    this.transport = factory(options.iframe, {
      gameOrigin: options.origin,
      ...(options.opaqueOrigin ? { opaqueOrigin: true } : {}),
      validate: parseInbound,
      onMessage: (message) => this.receive(message),
      hello,
    });
    void this.transport.ready.catch((error: unknown) => {
      if (!this.closed) {
        this.fatal('bridge-connect', error instanceof Error ? error.message : 'bridge connection failed');
      }
    });
    this.armReadyTimer();
    const monitorIntervalMs = options.monitorIntervalMs ?? 250;
    if (monitorIntervalMs > 0) {
      this.monitorTimer = setInterval(() => this.monitorDrops(), monitorIntervalMs);
    }
  }

  get dropped(): number {
    const dropped = this.transport.stats().dropped;
    return dropped.invalid + dropped.rateLimited + dropped.tooLarge;
  }

  get supportsFreshStill(): boolean {
    return this.readyPayload?.reportCaptureFresh === true;
  }

  send<T extends HostType>(type: T, payload: HostPayload<T>): boolean {
    if (isEditorMutation(type) && !canApply(this.options.role())) {
      this.report({ code: 'forbidden', message: `${type} is not allowed for the current role` });
      return false;
    }
    const parsed = hostToGameSchema.safeParse({ v: 1, id: this.nextId(), t: type, payload });
    if (!parsed.success) throw new TypeError(`invalid ${type} payload`);
    if (!this.readyPayload) {
      this.queued.push(parsed.data);
      return true;
    }
    this.transport.send(parsed.data);
    return true;
  }

  async changeLiveMode(mode: 'play' | 'edit'): Promise<void> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    if (!canApply(this.options.role())) throw new Error('forbidden');
    if (!this.readyPayload.manifest.capabilities.includes('live-edit')) throw new Error('live edit is unavailable');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: `mode:${mode}`, payload: {} });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      request,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (
      !result.success ||
      result.data.t !== 'mode.changed' ||
      result.data.payload.mode !== mode ||
      !result.data.payload.ok
    )
      throw new Error('live edit mode was not confirmed');
  }

  async applyScene(doc: SceneDoc): Promise<void> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    if (!canApply(this.options.role())) throw new Error('forbidden');
    if (!this.readyPayload.manifest.capabilities.includes('live-edit')) throw new Error('live edit is unavailable');
    const request = hostToGameSchema.parse({
      v: 1,
      id: this.nextId(),
      t: 'scene.apply',
      payload: { doc: SceneDocSchema.parse(doc) },
    });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      request,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'scene.applied' || !result.data.payload.ok)
      throw new Error('live scene edit was not confirmed');
  }

  async applyLiveDesign(payload: HostPayload<'design.apply'>): Promise<void> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    if (!canApply(this.options.role())) throw new Error('forbidden');
    if (!this.readyPayload.manifest.capabilities.includes('live-edit')) throw new Error('live edit is unavailable');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'design.apply', payload });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      request,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'design.applied' || result.data.payload.rev !== payload.rev)
      throw new Error('live design edit was not confirmed');
  }

  async request<T extends Extract<HostType, `test.${string}`>>(type: T, payload: HostPayload<T>): Promise<unknown> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const parsed = hostToGameSchema.safeParse({ v: 1, id: this.nextId(), t: type, payload });
    if (!parsed.success) throw new TypeError(`invalid ${type} payload`);
    const reply = await this.transport.request<Envelope<string, unknown>>(
      parsed.data,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'test.result') throw new TypeError('invalid test.result reply');
    if (!result.data.payload.ok) throw new Error(result.data.payload.error ?? 'test request failed');
    return result.data.payload.value;
  }

  /** Older and non-SDK games simply produce no still; bug reporting continues with diagnostics only. */
  async captureStill(
    offsetMs: 0 | 5_000 | 10_000,
    fresh = false,
  ): Promise<{ image: string; fallback?: boolean; capturedAt?: number } | undefined> {
    if (!this.readyPayload) return undefined;
    if (fresh && (offsetMs !== 0 || !this.supportsFreshStill)) return undefined;
    const parsed = hostToGameSchema.safeParse({
      v: 1,
      id: this.nextId(),
      t: 'capture.still',
      payload: fresh ? { offsetMs, fresh: true } : { offsetMs },
    });
    if (!parsed.success) throw new TypeError('invalid capture.still payload');
    try {
      const timeout = fresh ? 15_000 : this.readyPayload.reportCaptureAsync === true ? 55_000 : 500;
      const reply = await this.transport.request<Envelope<string, unknown>>(parsed.data, timeout);
      const result = gameToHostSchema.safeParse(reply);
      if (!result.success || result.data.t !== 'capture.frame') return undefined;
      const { image, fallback, capturedAt } = result.data.payload;
      return image
        ? { image, ...(fallback ? { fallback: true } : {}), ...(capturedAt !== undefined ? { capturedAt } : {}) }
        : undefined;
    } catch {
      return undefined;
    }
  }

  async restoreSave(payload: HostPayload<'save.restore'>): Promise<HostPayload<'save.restore'>> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const parsed = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'save.restore', payload });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      parsed,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'save.restored' || !result.data.payload.save)
      throw new Error('Save restore was not confirmed');
    return result.data.payload.save;
  }

  /** Serialize the running game now, for a named snapshot (#2330). Games built before it time out. */
  async captureSave(): Promise<HostPayload<'save.restore'>> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'save.capture', payload: {} });
    const reply = await this.transport.request<Envelope<string, unknown>>(request, 2000);
    const result = gameToHostSchema.safeParse(reply);
    if (result.success && result.data.t === 'save.captured') return result.data.payload.save;
    if (result.success && result.data.t === 'error') throw new Error(result.data.payload.message);
    throw new TypeError('invalid save.captured reply');
  }

  async captureReport(): Promise<string | undefined> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'report.capture', payload: {} });
    const reply = await this.transport.request<Envelope<string, unknown>>(request, 1500);
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'report.captured') throw new TypeError('invalid report.captured reply');
    return result.data.payload.screenshot;
  }

  async project(x: number, y: number, prefab?: string): Promise<[number, number, number] | null> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const parsed = hostToGameSchema.safeParse({
      v: 1,
      id: this.nextId(),
      t: 'editor.project',
      payload: { x, y, ...(prefab ? { prefab } : {}) },
    });
    if (!parsed.success) throw new TypeError('invalid editor.project payload');
    const reply = await this.transport.request<Envelope<string, unknown>>(
      parsed.data,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'editor.projected') throw new TypeError('invalid editor.projected reply');
    return result.data.payload.position;
  }

  async pick(x: number, y: number) {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const parsed = hostToGameSchema.safeParse({ v: 1, id: this.nextId(), t: 'editor.pick', payload: { x, y } });
    if (!parsed.success) throw new TypeError('invalid editor.pick payload');
    const reply = await this.transport.request<Envelope<string, unknown>>(
      parsed.data,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'editor.picked') throw new TypeError('invalid editor.picked reply');
    return result.data.payload.targets;
  }

  on<T extends GameType>(type: T, callback: (payload: GamePayload<T>) => void): () => void {
    const callbacks = this.handlers.get(type) ?? new Set();
    callbacks.add(callback as (payload: unknown) => void);
    this.handlers.set(type, callbacks);
    return () => callbacks.delete(callback as (payload: unknown) => void);
  }

  onError(callback: (failure: HostFailure) => void): () => void {
    this.errors.add(callback);
    return () => this.errors.delete(callback);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.transport.close();
    if (!this.readyPayload) this.rejectReady(new BridgeError('closed'));
    this.handlers.clear();
    this.errors.clear();
    this.queued.length = 0;
  }

  private receive(message: Envelope<string, unknown>): void {
    if (this.closed || message.t === 'hello') return;
    const parsed = gameToHostSchema.safeParse(message);
    if (!parsed.success) return;
    if (parsed.data.t === 'ready') {
      if (parsed.data.payload.protocol !== SDK_PROTOCOL) {
        return this.fatal('protocol-mismatch', `expected protocol ${SDK_PROTOCOL}`);
      }
      if (this.readyPayload) return;
      this.readyPayload = parsed.data.payload;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.resolveReady(parsed.data.payload);
      for (const queued of this.queued.splice(0)) {
        if (isEditorMutation(queued.t) && !canApply(this.options.role())) {
          this.report({ code: 'forbidden', message: `${queued.t} is not allowed for the current role` });
          continue;
        }
        this.transport.send(queued);
      }
    }
    /*
     * A game still downloading its startup assets reports load.progress before ready. Each report restarts the
     * deadline, so a slow phone link only fails when the frame goes silent (Dusk Helm on iPhone, 2026-11-24).
     */
    if (parsed.data.t === 'load.progress' && !this.readyPayload) this.armReadyTimer();
    if (parsed.data.t === 'error') {
      const { code, message } = parsed.data.payload;
      if (code === 'runtime-unsupported') return this.fatal(code, message);
      this.report(parsed.data.payload);
    }
    for (const callback of this.handlers.get(parsed.data.t) ?? []) callback(parsed.data.payload);
  }

  private armReadyTimer(): void {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    const timeoutMs = this.options.readyTimeoutMs ?? 30_000;
    this.readyTimer = setTimeout(() => this.fatal('ready-timeout', 'game did not become ready in time'), timeoutMs);
  }

  private monitorDrops(): void {
    const total = this.dropped;
    const added = Math.max(0, total - this.observedDrops);
    this.observedDrops = total;
    const now = this.now();
    for (let index = 0; index < added; index += 1) this.recentDrops.push(now);
    while (this.recentDrops[0] !== undefined && now - this.recentDrops[0] > 10_000) this.recentDrops.shift();
    if (this.recentDrops.length >= 10) this.fatal('bridge-abuse', 'bridge limits were breached repeatedly');
  }

  private fatal(code: string, message: string): void {
    if (this.closed) return;
    const failure = { code, message };
    try {
      this.report(failure);
    } finally {
      try {
        this.options.onFatal?.(failure);
      } finally {
        this.close();
      }
    }
  }

  private report(failure: HostFailure): void {
    for (const callback of this.errors) callback(failure);
  }

  private nextId(): string {
    nextMessageId += 1;
    return `host-${nextMessageId}`;
  }
}
