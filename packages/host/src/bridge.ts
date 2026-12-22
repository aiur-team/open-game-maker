import {
  SDK_PROTOCOL,
  gameToHostSchema,
  hostToGameSchema,
  type Envelope,
  type GameToHost,
  type HostToGame,
} from '@ogm/contracts/bridge';
import type { SceneHead } from '@ogm/contracts/browser';
import type { TextEntryOptions } from '@ogm/contracts/game';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';
import {
  BridgeError,
  openHostBridge,
  type Bridge,
  type HostBridgeOptions as TransportOptions,
} from '@ogm/iframe-bridge';

import {
  blocksPrivateHostMessage,
  canApply,
  editorMessages,
  ignoredStartBindings,
  parseInbound,
  type InboundEnvelope,
} from './bridge-inbound.js';
import { createLiveEditBridge } from './live-edit.js';
export { canApply } from './bridge-inbound.js';

export type Role = 'owner' | 'editor' | 'player' | 'watcher';
export type HostFailure = { code: string; message: string };
export type ReadyPayload = Extract<GameToHost, { t: 'ready' }>['payload'];

type HostType = Exclude<HostToGame['t'], 'hello' | 'host.textEntry.result'>;
type GameType = GameToHost['t'];
type HostPayload<T extends HostType> = Extract<HostToGame, { t: T }>['payload'];
type GamePayload<T extends GameType> = Extract<GameToHost, { t: T }>['payload'];
type TransportFactory = (iframe: HTMLIFrameElement, options: TransportOptions) => Bridge;

let nextMessageId = 0;

export interface HostBridgeOptions {
  iframe: HTMLIFrameElement;
  origin: string;
  opaqueOrigin?: boolean;
  offlineNonce?: string;
  ownedData?: boolean;
  hello: Extract<HostToGame, { t: 'hello' }>['payload'];
  role: () => Role;
  readyTimeoutMs?: number;
  /** Accept bounded, trusted host-side asset progress before game startup. */
  authenticatedBoot?: boolean;
  requestTimeoutMs?: number;
  monitorIntervalMs?: number;
  now?: () => number;
  onSceneStartupProgress?: () => void;
  onFatal?: (failure: HostFailure) => void;
  onTextEntry?: (request: TextEntryOptions, reply: (value: string | null) => void) => void;
  transportFactory?: TransportFactory;
}

export class HostBridge {
  readonly whenReady: Promise<ReadyPayload>;
  readonly liveEdit: ReturnType<typeof createLiveEditBridge>;

  private readonly transport: Bridge;
  private readonly handlers = new Map<string, Set<(payload: unknown, replyTo?: string) => void>>();
  private readonly errors = new Set<(failure: HostFailure) => void>();
  private readonly queued: HostToGame[] = [];
  private readonly recentDrops: number[] = [];
  private readonly now: () => number;
  private resolveReady!: (payload: ReadyPayload) => void;
  private rejectReady!: (error: Error) => void;
  private readyPayload: ReadyPayload | undefined;
  private readonly authenticatedBootDeadline: number | undefined;
  private textEntryRequestId: string | undefined;
  private textEntryResult: { id: string; value: string | null } | undefined;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  private sceneActivityStartedAt: number | undefined;
  private readonly startupScenes = new Set<string>();
  private sceneStartupFailures = 0;
  private sceneFailureStartedAt: number | undefined;
  private monitorTimer: ReturnType<typeof setInterval> | undefined;
  private observedDrops = 0;
  private closed = false;

  constructor(private readonly options: HostBridgeOptions) {
    this.now = options.now ?? (() => performance.now());
    this.authenticatedBootDeadline = options.authenticatedBoot ? this.now() + 5 * 60_000 : undefined;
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
      payload: options.ownedData
        ? { ...options.hello, capabilities: [...new Set([...options.hello.capabilities, OWNED_DATA_PLAY])] }
        : options.hello,
    };
    const factory = options.transportFactory ?? openHostBridge;
    this.transport = factory(options.iframe, {
      gameOrigin: options.origin,
      ...(options.opaqueOrigin ? { opaqueOrigin: true } : {}),
      ...(options.offlineNonce ? { offlineNonce: options.offlineNonce } : {}),
      validate: parseInbound,
      onMessage: (message) => this.receive(message),
      hello,
    });
    this.liveEdit = createLiveEditBridge({
      ready: () => this.readyPayload,
      role: options.role,
      ownedData: options.ownedData,
      nextId: () => this.nextId(),
      request: (message) => this.transport.request(message, options.requestTimeoutMs ?? 10_000),
      loadScene: (head) => this.loadScene(head),
      fatal: (code, message) => this.fatal(code, message),
    });
    void this.transport.ready.catch((error: unknown) => {
      if (!this.closed)
        this.fatal('bridge-connect', error instanceof Error ? error.message : 'bridge connection failed');
    });
    this.armReadyTimer(options.readyTimeoutMs ?? (options.authenticatedBoot ? 120_000 : undefined));
    const monitorIntervalMs = options.monitorIntervalMs ?? 250;
    if (monitorIntervalMs > 0) this.monitorTimer = setInterval(() => this.monitorDrops(), monitorIntervalMs);
  }

  get dropped(): number {
    const dropped = this.transport.stats().dropped;
    return dropped.invalid + dropped.rateLimited + dropped.tooLarge;
  }

  /** Reset the startup idle timer only for a bounded authenticated asset boot. */
  noteAuthenticatedBootProgress(): void {
    if (this.closed || this.readyPayload || this.authenticatedBootDeadline === undefined) return;
    this.armReadyTimer();
  }

  send<T extends HostType>(type: T, payload: HostPayload<T>): boolean {
    return this.sendTracked(type, payload) !== undefined;
  }

  /** Return the envelope id so callers can match an acknowledgment to this particular update. */
  sendTracked<T extends HostType>(type: T, payload: HostPayload<T>): string | undefined {
    if (editorMessages.has(type) && !canApply(this.options.role())) {
      this.report(this.failureForHost({ code: 'forbidden', message: `${type} is not allowed for the current role` }));
      return undefined;
    }
    const parsed = hostToGameSchema.safeParse({ v: 1, id: this.nextId(), t: type, payload });
    if (!parsed.success) throw new TypeError(`invalid ${type} payload`);
    if (this.options.ownedData && blocksPrivateHostMessage(type, parsed.data)) return undefined;
    if (!this.readyPayload && parsed.data.t !== 'scenes.result') {
      this.queued.push(parsed.data);
      return parsed.data.id;
    }
    let sceneStartupProgress = false;
    // Finished scene requests are startup progress, including failures a game may handle with a fallback.
    if (!this.readyPayload && parsed.data.t === 'scenes.result') {
      const now = this.now();
      this.sceneActivityStartedAt ??= now;
      if (parsed.data.payload.ok && parsed.data.payload.kind === 'read') {
        const doc = parsed.data.payload.head.doc;
        const key = `${doc.game}/${doc.scene}`;
        if (!this.startupScenes.has(key) && this.startupScenes.size < 1_000) {
          this.startupScenes.add(key);
          this.sceneActivityStartedAt = now;
        }
      }
      // A retry loop must not keep the loading screen alive forever, even if some requests succeed.
      if (now - this.sceneActivityStartedAt < 120_000) {
        if (parsed.data.payload.ok) {
          this.sceneStartupFailures = 0;
          this.sceneFailureStartedAt = undefined;
          sceneStartupProgress = true;
        } else {
          // Give a failed pool time to settle, but bound both the number and duration of retries.
          this.sceneFailureStartedAt ??= now;
          sceneStartupProgress = this.sceneStartupFailures++ < 1_000 && now - this.sceneFailureStartedAt < 120_000;
        }
      }
    }
    this.transport.send(parsed.data);
    if (sceneStartupProgress) {
      this.armReadyTimer();
      this.options.onSceneStartupProgress?.();
    }
    return parsed.data.id;
  }

  async request<T extends Extract<HostType, `test.${string}`>>(type: T, payload: HostPayload<T>): Promise<unknown> {
    if (this.options.ownedData) throw new Error('Test requests are unavailable in private play.');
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
  async captureStill(offsetMs: 0 | 5_000 | 10_000): Promise<{ image: string; fallback?: boolean } | undefined> {
    if (this.options.ownedData || !this.readyPayload) return undefined;
    const parsed = hostToGameSchema.safeParse({ v: 1, id: this.nextId(), t: 'capture.still', payload: { offsetMs } });
    if (!parsed.success) throw new TypeError('invalid capture.still payload');
    try {
      const timeout = this.readyPayload.reportCaptureAsync === true ? 55_000 : 500;
      const reply = await this.transport.request<Envelope<string, unknown>>(parsed.data, timeout);
      const result = gameToHostSchema.safeParse(reply);
      if (!result.success || result.data.t !== 'capture.frame') return undefined;
      const { image, fallback } = result.data.payload;
      return image ? { image, ...(fallback ? { fallback: true } : {}) } : undefined;
    } catch {
      return undefined;
    }
  }

  async restoreSave(
    payload: HostPayload<'save.restore'>,
    options?: { allowLegacyAck?: boolean },
  ): Promise<HostPayload<'save.restore'>> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const parsed = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'save.restore', payload });
    let reply: Envelope<string, unknown>;
    try {
      reply = await this.transport.request<Envelope<string, unknown>>(
        parsed,
        this.options.requestTimeoutMs ?? (this.readyPayload.manifest.asyncSaves ? 55_000 : 10_000),
      );
    } catch (error) {
      if (this.readyPayload.manifest.asyncSaves)
        this.report({ code: 'save_restore_failed', message: 'Save restore did not finish' });
      throw error;
    }
    const result = gameToHostSchema.safeParse(reply);
    if (result.success && result.data.t === 'error') {
      const failure = this.failureForHost(result.data.payload);
      this.report(failure);
      throw new Error(failure.message);
    }
    if (!result.success || result.data.t !== 'save.restored') throw new Error('Save restore was not confirmed');
    if (result.data.payload.save) return this.saveForHost(result.data.payload.save);
    // Startup needs the receipt alone. Manual loads use the returned state after any migration.
    if (options?.allowLegacyAck) return this.saveForHost(payload);
    throw new Error('Save restore was not confirmed');
  }

  /** Request the game's final save flush before the host suspends. */
  async suspend(options?: { closing?: boolean }): Promise<void> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'lifecycle.suspend', payload: options ?? {} });
    const reply = await this.transport.request<Envelope<string, unknown>>(request, options?.closing ? 1000 : 250);
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'lifecycle.suspend.ack' || result.data.replyTo !== request.id) {
      throw new Error('Suspend was not acknowledged');
    }
  }

  /** Serialize the running game now. Games built before capture support time out. */
  async captureSave(payload: HostPayload<'save.capture'> = {}): Promise<HostPayload<'save.restore'>> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'save.capture', payload });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      request,
      this.readyPayload.manifest.asyncSaves ? 55_000 : 2000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (result.success && result.data.t === 'save.captured') {
      if (payload.forAutoSave && !result.data.payload.autoSaveReady) {
        throw new Error('This game build does not support manual Auto saves');
      }
      return this.saveForHost(result.data.payload.save);
    }
    if (result.success && result.data.t === 'error') throw new Error(this.failureForHost(result.data.payload).message);
    throw new TypeError('invalid save.captured reply');
  }

  async captureReport(): Promise<string | undefined> {
    if (this.options.ownedData) return undefined;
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

  /** Ask for `editor.screen` about these things from now on, instead of the last ones. False if the build cannot. */
  track(ids: readonly string[]): boolean {
    return this.readyPayload?.screenTracking === true && this.send('editor.track', { ids: [...ids] });
  }

  async loadScene(head: SceneHead): Promise<void> {
    if (!this.readyPayload) throw new BridgeError('not_ready');
    if (!canApply(this.options.role())) throw new Error('Scene loading is not allowed for the current role');
    if (!this.readyPayload.sceneLoading) throw new Error('This build cannot load saved scenes');
    const request = hostToGameSchema.parse({ v: 1, id: this.nextId(), t: 'editor.scene.load', payload: head });
    const reply = await this.transport.request<Envelope<string, unknown>>(
      request,
      this.options.requestTimeoutMs ?? 10_000,
    );
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'editor.scene.loaded')
      throw new TypeError('invalid editor.scene.loaded reply');
    if (!result.data.payload.ok) throw new Error(result.data.payload.reason);
  }

  on<T extends GameType>(type: T, callback: (payload: GamePayload<T>, replyTo?: string) => void): () => void {
    const callbacks = this.handlers.get(type) ?? new Set();
    callbacks.add(callback as (payload: unknown, replyTo?: string) => void);
    this.handlers.set(type, callbacks);
    return () => callbacks.delete(callback as (payload: unknown, replyTo?: string) => void);
  }

  onError(callback: (failure: HostFailure) => void): () => void {
    this.errors.add(callback);
    return () => this.errors.delete(callback);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.textEntryResult = undefined;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.transport.close();
    if (!this.readyPayload) this.rejectReady(new BridgeError('closed'));
    this.handlers.clear();
    this.errors.clear();
    this.queued.length = 0;
  }

  private receive(message: InboundEnvelope): void {
    if (this.closed || message.t === 'hello') return;
    const parsed = gameToHostSchema.safeParse(message);
    if (!parsed.success) return;
    const { t: type } = parsed.data;
    if (
      this.options.ownedData &&
      (type === 'event' ||
        type === 'fault' ||
        type === 'audio.relay' ||
        type === 'report.captured' ||
        type === 'capture.frame' ||
        type === 'test.result' ||
        /^(?:net\.|host\.external\.)/u.test(type))
    )
      return;
    if (parsed.data.t === 'ready') {
      if (parsed.data.payload.protocol !== SDK_PROTOCOL) {
        return this.fatal('protocol-mismatch', `expected protocol ${SDK_PROTOCOL}`);
      }
      if (this.readyPayload) return;
      const ignored = message[ignoredStartBindings];
      if (ignored) {
        const details = this.options.ownedData ? '' : ` ${JSON.stringify(ignored)}`;
        console.error(`Ignoring portable.pad actions${details} bound to reserved start`);
      }
      this.readyPayload = parsed.data.payload;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.resolveReady(parsed.data.payload);
      for (const queued of this.queued.splice(0)) {
        if (editorMessages.has(queued.t) && !canApply(this.options.role())) {
          this.report(
            this.failureForHost({ code: 'forbidden', message: `${queued.t} is not allowed for the current role` }),
          );
          continue;
        }
        this.transport.send(queued);
      }
    }
    /*
     * A game still downloading its startup assets reports load.progress before ready. Each report restarts the
     * idle timer, so slow phone links can keep booting while data arrives (Dusk Helm on iPhone, 2026-11-24).
     */
    if (parsed.data.t === 'load.progress' && !this.readyPayload) this.armReadyTimer();
    if (parsed.data.t === 'host.textEntry.open' && this.options.onTextEntry) {
      const { id, payload } = parsed.data;
      if (this.textEntryResult?.id === id) {
        this.replyTextEntry(id, this.textEntryResult.value);
        return;
      }
      if (this.textEntryRequestId === id) return;
      if (this.textEntryRequestId) {
        this.replyTextEntry(id, null);
        return;
      }
      this.textEntryResult = undefined;
      this.textEntryRequestId = id;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.options.onTextEntry(payload, (value) => this.replyTextEntry(id, value));
    }
    if (this.textEntryRequestId && (parsed.data.t === 'host.pause' || parsed.data.t === 'input.rawKey')) return;
    let payload: unknown = parsed.data.payload;
    if (parsed.data.t === 'error') {
      const { code, message } = parsed.data.payload;
      if (
        code === 'runtime-unsupported' ||
        code === 'runtime-out-of-memory' ||
        code.startsWith('live_edit_') ||
        (code === 'boot_failed' && this.textEntryRequestId)
      ) {
        return this.fatal(code, message);
      }
      const failure = this.failureForHost(parsed.data.payload);
      this.report(failure);
      payload = failure;
    } else if (parsed.data.t === 'save.write') {
      payload = this.saveForHost(parsed.data.payload);
    } else if (
      this.options.ownedData &&
      (parsed.data.t === 'save.captured' || parsed.data.t === 'save.restored') &&
      parsed.data.payload.save?.thumbnail !== undefined
    ) {
      payload = { ...parsed.data.payload, save: this.saveForHost(parsed.data.payload.save) };
    }
    for (const callback of this.handlers.get(type) ?? []) {
      if (parsed.data.replyTo) callback(payload, parsed.data.replyTo);
      else callback(payload);
    }
  }

  private armReadyTimer(timeoutMs = this.options.readyTimeoutMs ?? 30_000): void {
    if (this.authenticatedBootDeadline !== undefined) {
      const remaining = this.authenticatedBootDeadline - this.now();
      if (remaining <= 0 && this.readyTimer !== undefined) return;
      timeoutMs = Math.max(0, Math.min(timeoutMs, remaining));
    }
    if (this.readyTimer) clearTimeout(this.readyTimer);
    if (this.textEntryRequestId) return;
    this.readyTimer = setTimeout(() => this.fatal('ready-timeout', 'game did not become ready in time'), timeoutMs);
  }

  private replyTextEntry(replyTo: string, value: string | null): void {
    if (this.closed) return;
    const response = hostToGameSchema.parse({
      v: 1,
      id: this.nextId(),
      t: 'host.textEntry.result',
      replyTo,
      payload: { value },
    });
    // A player can answer during mount, so this response must bypass the ready queue.
    this.transport.send(response);
    if (this.textEntryRequestId === replyTo) {
      this.textEntryResult = { id: replyTo, value };
      this.textEntryRequestId = undefined;
      if (!this.readyPayload) this.armReadyTimer();
    }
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
    const failure = this.failureForHost({ code, message });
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

  private failureForHost(failure: HostFailure): HostFailure {
    return this.options.ownedData
      ? { code: 'owned-data-frame', message: 'The game could not communicate with the app.' }
      : failure;
  }

  private saveForHost(save: HostPayload<'save.restore'>): HostPayload<'save.restore'> {
    if (!this.options.ownedData || save.thumbnail === undefined) return save;
    const nativeSave = { ...save };
    delete nativeSave.thumbnail;
    return nativeSave;
  }

  private nextId(): string {
    nextMessageId += 1;
    return `host-${nextMessageId}`;
  }
}
