import { isSaveBytes, type SaveData } from '@ogm/contracts/browser';

import type { SaveDelivery, SaveMachine, SaveMachineOptions, SaveState, SaveWriteReason } from './machine.js';

export class SaveMachineController<S> implements SaveMachine<S> {
  private currentState: SaveState = 'idle';
  private dirty = false;
  private disposed = false;
  private dirtyVersion = 0;
  private captureId = 0;
  private inFlight = false;
  private pendingRestores = 0;
  private pendingReason: SaveWriteReason | undefined;
  private pendingSave: SaveData<S> | undefined;
  private pendingSaveVersion = 0;
  private afterMigration: SaveWriteReason | undefined;
  private failedMigration: SaveData<S> | undefined;
  private readonly pendingSuspends: Array<() => void> = [];
  private lastSafe: SaveData<S> | undefined;
  private readonly intervalId: ReturnType<typeof setInterval>;
  private readonly visibilityDocument: SaveMachineOptions<S>['visibilityDocument'];

  constructor(private readonly options: SaveMachineOptions<S>) {
    this.lastSafe =
      options.instance.canSaveNow?.() === false ? undefined : structuredClone(options.instance.serialize());
    this.intervalId = setInterval(() => this.write('interval'), options.intervalMs ?? 30_000);
    this.visibilityDocument = options.visibilityDocument ?? (typeof document === 'undefined' ? undefined : document);
    this.visibilityDocument?.addEventListener('visibilitychange', this.onVisibility);
  }

  private readonly onVisibility = () => {
    if (this.visibilityDocument?.visibilityState === 'hidden') this.write('hidden');
  };

  rememberSafe(save: SaveData<S>): void {
    this.lastSafe = structuredClone(save);
  }

  private transition(state: SaveState): void {
    this.currentState = state;
    this.options.onState?.(state);
  }

  private notifyWritePosted(save: SaveData<S> | undefined, delivery: SaveDelivery, acknowledge?: () => void): void {
    if ((!save || !this.options.onSaveWritten) && !acknowledge) return;
    const notify = () => {
      try {
        if (save) this.options.onSaveWritten?.(save);
      } catch (error) {
        console.warn('The game could not acknowledge its written save', error);
      }
      acknowledge?.();
    };
    if (!delivery) notify();
    else
      void delivery.then((posted) => {
        if (posted && !this.disposed) notify();
      });
  }

  private finishRestore(): void {
    if (this.pendingRestores > 0) this.pendingRestores -= 1;
  }

  private cancelCapture(): void {
    this.captureId += 1;
    this.inFlight = false;
    this.pendingReason = undefined;
    this.pendingSave = undefined;
    this.afterMigration = undefined;
    // An incoming restore supersedes a queued suspend capture.
    for (const acknowledge of this.pendingSuspends.splice(0)) acknowledge();
  }

  private write(reason: SaveWriteReason, supplied?: SaveData<S>, acknowledgeSuspend?: () => void): void {
    if (this.disposed) return;
    if (this.options.isSuspended?.() || (supplied === undefined && this.pendingRestores > 0)) {
      acknowledgeSuspend?.();
      return;
    }
    if (!this.dirty && supplied === undefined && !acknowledgeSuspend) return;
    if (this.failedMigration && !this.inFlight && supplied === undefined) {
      const retry = this.failedMigration;
      const wasDirty = this.dirty;
      this.failedMigration = undefined;
      try {
        this.write('migration', retry);
      } catch (error) {
        this.failedMigration = retry;
        throw error;
      }
      this.dirty = wasDirty;
    }
    if (this.inFlight) {
      if (acknowledgeSuspend) this.pendingSuspends.push(acknowledgeSuspend);
      else if (supplied !== undefined) {
        this.pendingSave = structuredClone(supplied);
        this.pendingSaveVersion = this.dirtyVersion;
        this.afterMigration = undefined;
        this.pendingReason = reason;
      } else if (this.pendingSave) this.afterMigration = reason;
      else this.pendingReason = reason;
      return;
    }
    if (
      supplied === undefined &&
      this.options.instance.serializeAsync &&
      this.options.instance.canSaveNow?.() !== false
    ) {
      this.startCapture(reason, acknowledgeSuspend);
      return;
    }
    this.writeSync(reason, supplied, acknowledgeSuspend);
  }

  private startCapture(reason: SaveWriteReason, acknowledgeSuspend?: () => void): void {
    const startedAt = this.dirtyVersion;
    const startedCapture = ++this.captureId;
    this.inFlight = true;
    this.transition('pending_local');
    let snapshot: Promise<SaveData<S>>;
    try {
      snapshot = this.options.instance.serializeAsync!();
    } catch (error) {
      this.inFlight = false;
      this.options.onError?.(error);
      return;
    }
    void snapshot
      .then((snapshot) => {
        if (this.disposed || startedCapture !== this.captureId) return;
        if (this.pendingSave) {
          if (acknowledgeSuspend) this.pendingSuspends.push(acknowledgeSuspend);
          return;
        }
        if (this.options.isSuspended?.()) {
          acknowledgeSuspend?.();
          return;
        }
        const save = structuredClone(snapshot);
        const payload = { ...save, reason };
        if (acknowledgeSuspend) delete payload.thumbnail;
        const delivery = this.options.send('save.write', payload);
        this.lastSafe = structuredClone(save);
        this.dirty = this.dirtyVersion !== startedAt;
        this.transition('saved_local');
        this.notifyWritePosted(save, delivery, acknowledgeSuspend);
      })
      .catch((error: unknown) => {
        if (!this.disposed && startedCapture === this.captureId) this.options.onError?.(error);
      })
      .finally(() => this.finishCapture(startedCapture));
  }

  private finishCapture(startedCapture: number): void {
    if (startedCapture !== this.captureId) return;
    this.inFlight = false;
    const next = this.pendingReason;
    const supplied = this.pendingSave;
    const suppliedVersion = this.pendingSaveVersion;
    const followup = this.afterMigration;
    const suspends = this.pendingSuspends.splice(0);
    this.pendingReason = undefined;
    this.pendingSave = undefined;
    this.afterMigration = undefined;
    try {
      if (next && (supplied || (this.dirty && !suspends.length))) this.write(next, supplied);
      if (supplied && this.dirtyVersion !== suppliedVersion) {
        this.dirty = true;
        if (followup && !suspends.length) this.write(followup);
      }
      if (suspends.length) this.write('hidden', undefined, () => suspends.forEach((acknowledge) => acknowledge()));
    } catch (error) {
      if (supplied) this.failedMigration = supplied;
      this.dirty = true;
      this.options.onError?.(error);
    }
  }

  private writeSync(reason: SaveWriteReason, supplied?: SaveData<S>, acknowledgeSuspend?: () => void): void {
    let save = supplied;
    let serialized = false;
    if (save === undefined) {
      if (this.options.instance.canSaveNow?.() === false) {
        if (this.lastSafe === undefined) {
          acknowledgeSuspend?.();
          return;
        }
        save = this.lastSafe;
      } else {
        save = this.options.instance.serialize();
        serialized = true;
        const thumbnail = acknowledgeSuspend ? undefined : this.options.captureThumbnail?.();
        if (thumbnail && !isSaveBytes(save.data)) {
          const pictured = { ...save, thumbnail };
          // Leave room for the bridge envelope and do not make a previously valid large save too big.
          if (new TextEncoder().encode(JSON.stringify(pictured)).byteLength < 200_000) save = pictured;
        }
        this.rememberSafe(save);
      }
    } else {
      this.rememberSafe(save);
    }
    this.transition('pending_local');
    const payload = { ...structuredClone(save), reason };
    // Portable slots omit thumbnails. Keep them from blocking suspend writes at the bridge.
    if (acknowledgeSuspend) delete payload.thumbnail;
    const delivery = this.options.send('save.write', payload);
    this.dirty = false;
    this.transition('saved_local');
    this.notifyWritePosted(serialized ? save : undefined, delivery, acknowledgeSuspend);
  }

  markDirty(): void {
    if (this.options.isSuspended?.()) return;
    this.dirty = true;
    this.dirtyVersion += 1;
  }
  pause(): void {
    this.write('pause');
  }
  checkpoint(): void {
    this.write('checkpoint');
  }
  hidden(): void {
    this.write('hidden');
  }
  suspend(acknowledge: () => void): void {
    this.write('hidden', undefined, acknowledge);
  }
  interval(): void {
    this.write('interval');
  }
  restoring(): void {
    this.pendingRestores += 1;
    this.cancelCapture();
  }
  restored(save: SaveData<S>): void {
    if (this.options.isSuspended?.()) {
      this.finishRestore();
      return;
    }
    this.cancelCapture();
    this.failedMigration = undefined;
    this.finishRestore();
    this.rememberSafe(save);
    this.dirty = false;
  }
  restoreFailed(): void {
    this.finishRestore();
  }
  migrated(save: SaveData<S>): void {
    this.write('migration', save);
  }
  savedCloud(): void {
    this.transition('saved_cloud');
  }
  conflict(): void {
    this.transition('conflict');
  }
  queued(): void {
    this.transition('queued');
  }
  readOnly(): void {
    this.transition('read_only');
  }
  state(): SaveState {
    return this.currentState;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.intervalId);
    this.visibilityDocument?.removeEventListener('visibilitychange', this.onVisibility);
  }
}
