import {
  BRIDGE_MAX_BYTES,
  BRIDGE_MAX_MSGS_PER_S,
  REPORT_CAPTURE_MAX_CHARS,
  type Envelope,
} from '@ogm/contracts/bridge';
import { BridgeError } from './errors.js';
import {
  binaryReplyMatches,
  decodeBinarySave,
  encodeBinarySave,
  isBinarySaveWire,
  type WireSave,
} from './binary-save.js';
import { TokenBucket } from './limits.js';
import type { Bridge, BridgeStats, Validator } from './types.js';

// prettier-ignore
export interface PortOptions { validate: Validator; onMessage: (env: Envelope<string, unknown>) => void; now?: () => number; allowLargeScene?: boolean; }
// prettier-ignore
interface HandshakeOptions extends PortOptions { localWindow: Window; origin: string; source?: MessageEventSource | null; cleanup?: () => void; }
// prettier-ignore
type Pending = { resolve: (value: unknown) => void; reject: (error: BridgeError) => void; timer: ReturnType<typeof setTimeout>; type: string; };
type DeferredSave = { data: WireSave; migration: boolean; settle: (posted: boolean) => void };
type Drop = keyof BridgeStats['dropped'];
const zeroStats = (): BridgeStats => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 });
const captureLimit = REPORT_CAPTURE_MAX_CHARS + 1024;
/** The start of a save sent as text, as every SDK writes it: readable without parsing what is over the limit. */
const TEXT_SAVE = /^\{"v":1,"id":"[^"]{1,64}","t":"save\.write"/;
/** Saved tile grids and object maps can outgrow the ordinary envelope limit. */
export const LARGE_SCENE_MAX_CHARS = 16 * 1024 * 1024;

// prettier-ignore
export class PortBridge implements Bridge {
  readonly ready: Promise<void>;
  private readonly state = zeroStats();
  private readonly bucket = new TokenBucket(BRIDGE_MAX_MSGS_PER_S, BRIDGE_MAX_MSGS_PER_S);
  private readonly largeMessageBucket = new TokenBucket(6, 6);
  private readonly saveBucket = new TokenBucket(4, 4);
  private readonly saveRestoreBucket = new TokenBucket(4, 4);
  private readonly saveReplyBucket = new TokenBucket(BRIDGE_MAX_MSGS_PER_S, BRIDGE_MAX_MSGS_PER_S);
  private readonly outgoingSaveBucket = new TokenBucket(4, 4);
  private readonly pending = new Map<string, Pending>();
  private readonly saveStream = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  private saveSequence = 0;
  private readonly deferredSaves: DeferredSave[] = [];
  private readonly inboundSaves: WireSave[] = [];
  private deferredTimer: ReturnType<typeof setTimeout> | undefined;
  private inboundTimer: ReturnType<typeof setTimeout> | undefined;
  private port: MessagePort | undefined;
  private settled = false;
  private closed = false;
  private lastError = -Infinity;
  private errorId = 0;
  private resolveReady!: () => void;
  private rejectReady!: (error: BridgeError) => void;
  constructor(private readonly opts: PortOptions, private readonly cleanup = () => undefined) {
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
  }
  attach(port: MessagePort): void {
    if (this.settled) return port.close();
    this.port = port;
    this.settled = true;
    port.onmessage = ({ data }) => this.receive(data);
    port.start();
    this.cleanup();
    this.resolveReady();
  }
  fail(error: BridgeError): void {
    if (this.settled) return;
    this.settled = true;
    this.cleanup();
    this.rejectReady(error);
  }
  send(env: Envelope<string, unknown>): void | Promise<boolean> {
    if (!this.port) throw new BridgeError(this.closed ? 'closed' : 'not_ready');
    if (env.t === 'save.restore') this.clearInboundSaves();
    const binary = encodeBinarySave(env);
    if (binary) {
      if (env.t === 'save.write' || env.t === 'save.captured')
        binary.order = { stream: this.saveStream, sequence: ++this.saveSequence };
      if (env.t === 'save.write' && this.closed) return Promise.resolve(false);
      if (env.t === 'save.write' && (this.deferredSaves.length > 0 || !this.outgoingSaveBucket.take(this.now()))) {
        const migration = typeof env.payload === 'object' && env.payload !== null &&
          (env.payload as { reason?: unknown }).reason === 'migration';
        const last = this.deferredSaves.at(-1);
        const replace = last && !last.migration && !migration;
        if (!replace && this.deferredSaves.length >= 4) throw new Error('save transfer backlog full');
        const data = { ...binary, bytes: new Uint8Array(binary.bytes) };
        return new Promise((settle) => {
          if (replace) {
            last.settle(false);
            this.deferredSaves[this.deferredSaves.length - 1] = { data, migration, settle };
          } else this.deferredSaves.push({ data, migration, settle });
          this.scheduleDeferredSave();
        });
      }
      this.port.postMessage(binary);
      this.state.sent += 1;
      return;
    }
    const data = JSON.stringify(env);
    const limit = (env.t === 'editor.scene.load' || env.t === 'scene.apply') && env.replyTo === undefined ? LARGE_SCENE_MAX_CHARS
      : env.t === 'capture.frame' && env.replyTo ? captureLimit : BRIDGE_MAX_BYTES;
    if (data.length > limit) throw new BridgeError('too_large');
    this.port.postMessage(data);
    this.state.sent += 1;
  }
  request<R>(env: Envelope<string, unknown>, timeoutMs = 5000): Promise<R> {
    if (!this.port) return Promise.reject(new BridgeError(this.closed ? 'closed' : 'not_ready'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(env.id);
        reject(new BridgeError('timeout'));
      }, timeoutMs);
      this.pending.set(env.id, { resolve: resolve as (value: unknown) => void, reject, timer, type: env.t });
      try { this.send(env); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(env.id);
        reject(error);
      }
    });
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearDeferredSaves();
    this.clearInboundSaves();
    this.port?.close();
    if (!this.settled) this.fail(new BridgeError('closed'));
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new BridgeError('closed'));
    }
    this.pending.clear();
  }
  stats(): BridgeStats {
    return { ...this.state, dropped: { ...this.state.dropped } };
  }
  private receive(data: unknown): void {
    if (this.closed) return;
    if (typeof data !== 'string') return this.receiveBinary(data);
    const large = data.length > BRIDGE_MAX_BYTES;
    const scene = large && this.opts.allowLargeScene === true && data.length <= LARGE_SCENE_MAX_CHARS;
    const capture = large && data.length <= captureLimit && Array.from(this.pending.values()).some((pending) => pending.type === 'capture.still');
    if (large && !scene && !capture) return this.drop('tooLarge');
    if (large && !this.largeMessageBucket.take(this.now())) return this.drop('rateLimited');
    /* The sender takes a save as written once it is posted, so in a rush saves have the small budget of their own. */
    if (!this.bucket.take(this.now()) && !(TEXT_SAVE.test(data) && this.saveBucket.take(this.now()))) return this.drop('rateLimited');
    let env: Envelope<string, unknown> | null;
    try {
      const raw: unknown = JSON.parse(data);
      if (large) {
        if (!raw || typeof raw !== 'object') return this.drop('invalid');
        const { t, replyTo } = raw as Partial<Envelope<string, unknown>>;
        const isScene = scene && (t === 'editor.scene.load' || t === 'scene.apply') && replyTo === undefined;
        const isCapture = capture && t === 'capture.frame' && typeof replyTo === 'string' && this.pending.get(replyTo)?.type === 'capture.still';
        if (!isScene && !isCapture) return this.drop('tooLarge');
      }
      env = this.opts.validate(raw);
    } catch { return this.drop('invalid'); }
    if (!env) return this.drop('invalid');
    this.state.received += 1;
    this.dispatch(env);
  }
  private receiveBinary(data: unknown): void {
    if (!isBinarySaveWire(data)) return this.drop('invalid');
    if (data.type === 'save.write') {
      if (this.restoring() && data.reason !== 'migration') return;
      if (this.inboundSaves.length || !this.saveBucket.take(this.now())) {
        const last = this.inboundSaves.at(-1);
        if (last && last.reason !== 'migration' && data.reason !== 'migration') this.inboundSaves[this.inboundSaves.length - 1] = data;
        else if (this.inboundSaves.length < 4) this.inboundSaves.push(data);
        else return this.drop('rateLimited');
        this.scheduleInboundSave();
        return;
      }
    } else {
      const budget = data.type === 'save.restore' ? this.saveRestoreBucket : this.saveReplyBucket;
      if (!budget.take(this.now())) return this.drop('rateLimited');
    }
    this.dispatchBinary(data);
  }
  private dispatchBinary(data: unknown): void {
    const raw = decodeBinarySave(data);
    if (!raw || !binaryReplyMatches(raw, raw.replyTo ? this.pending.get(raw.replyTo)?.type : undefined)) return this.drop('invalid');
    let env: Envelope<string, unknown> | null;
    try { env = this.opts.validate(raw); } catch { return this.drop('invalid'); }
    if (!env) return this.drop('invalid');
    this.state.received += 1;
    this.dispatch(env);
  }
  private restoring(): boolean {
    return Array.from(this.pending.values()).some((request) => request.type === 'save.restore');
  }
  private scheduleInboundSave(): void {
    if (this.inboundTimer !== undefined || this.closed) return;
    this.inboundTimer = setTimeout(() => {
      this.inboundTimer = undefined;
      if (!this.inboundSaves.length || this.closed) return;
      if (!this.saveBucket.take(this.now())) return this.scheduleInboundSave();
      const data = this.inboundSaves.shift()!;
      if (!this.restoring() || data.reason === 'migration') this.dispatchBinary(data);
      if (this.inboundSaves.length) this.scheduleInboundSave();
    }, 300);
  }
  private clearInboundSaves(): void {
    if (this.inboundTimer !== undefined) clearTimeout(this.inboundTimer);
    this.inboundTimer = undefined;
    this.inboundSaves.length = 0;
  }
  private scheduleDeferredSave(): void {
    if (this.deferredTimer !== undefined || this.closed) return;
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = undefined;
      if (!this.deferredSaves.length || this.closed || !this.port) return;
      if (!this.outgoingSaveBucket.take(this.now())) return this.scheduleDeferredSave();
      const save = this.deferredSaves.shift()!;
      this.port.postMessage(save.data);
      this.state.sent += 1;
      save.settle(true);
      if (this.deferredSaves.length) this.scheduleDeferredSave();
    }, 300);
  }
  private clearDeferredSaves(): void {
    if (this.deferredTimer !== undefined) clearTimeout(this.deferredTimer);
    this.deferredTimer = undefined;
    for (const save of this.deferredSaves.splice(0)) save.settle(false);
  }
  private dispatch(env: Envelope<string, unknown>): void {
    // Loading deliberately replaces the pending game state; do not send an older delayed checkpoint afterward.
    if (env.t === 'save.restore') this.clearDeferredSaves();
    const request = env.replyTo ? this.pending.get(env.replyTo) : undefined;
    if (!request) return this.opts.onMessage(env);
    this.pending.delete(env.replyTo!);
    clearTimeout(request.timer);
    request.resolve(env);
  }
  private drop(kind: Drop): void {
    this.state.dropped[kind] += 1;
    const now = this.now();
    if (now - this.lastError < 1000) return;
    this.lastError = now;
    this.send({
      v: 1, id: `bridge-error-${++this.errorId}`, t: 'error',
      payload: { code: 'dropped', message: `tooLarge=${this.state.dropped.tooLarge} rateLimited=${this.state.dropped.rateLimited} invalid=${this.state.dropped.invalid}` },
    });
  }
  private now(): number {
    return this.opts.now ? this.opts.now() : performance.now();
  }
}

export function attachPort(port: MessagePort, opts: PortOptions): Bridge {
  const bridge = new PortBridge(opts);
  bridge.attach(port);
  return bridge;
}
// prettier-ignore
export function waitForHello(
  opts: HandshakeOptions,
  accept: (event: MessageEvent, connect: (port: MessagePort) => void) => void,
): PortBridge {
  const bridge = new PortBridge(opts, () => {
    opts.localWindow.removeEventListener('message', listener);
    opts.cleanup?.();
  });
  const listener = (event: MessageEvent) => {
    if (event.origin !== opts.origin || (opts.source !== undefined && event.source !== opts.source)) return;
    if (typeof event.data !== 'string' || event.data.length > BRIDGE_MAX_BYTES) return;
    let env: Envelope<string, unknown> | null;
    try { env = opts.validate(JSON.parse(event.data)); }
    catch { return; }
    if (env?.t !== 'hello') return;
    accept(event, (port) => {
      bridge.attach(port);
      queueMicrotask(() => opts.onMessage(env!));
    });
  };
  opts.localWindow.addEventListener('message', listener);
  return bridge;
}
