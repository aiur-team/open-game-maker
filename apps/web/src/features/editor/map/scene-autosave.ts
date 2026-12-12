type Snapshot<T> = { rev: number; doc: T; saved: T };

/** Reapply only edits made since the sent snapshot to the server's merged head. */
export function rebaseSceneEdit<T>(sent: T, edited: T, saved: T): T {
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const same = (a: unknown, b: unknown) => a === b || (!record(a) && !record(b) && equal(a, b));
  const rebase = (base: unknown, next: unknown, head: unknown, path: string[] = []): unknown => {
    if (same(base, next)) return head;
    // The scene store merges each tile, object and HD-2D section as a whole unit.
    if (
      (path[0] === 'layers' && path[2] === 'tiles' && path.length === 4) ||
      ((path[0] === 'objects' || path[0] === 'hd2d') && path.length === 2)
    )
      return equal(base, next) ? head : next;
    if (!record(base) || !record(next)) return next;
    if (path[0] === 'layers' && path.length === 2) {
      const { tiles: beforeTiles, ...before } = base;
      const { tiles: nextTiles, ...after } = next;
      const headLayer = record(head) && head.kind === next.kind ? head : undefined;
      const { tiles: headTiles, ...headSettings } = headLayer ?? {};
      const settingsChanged = !equal(before, after);
      const settings = settingsChanged || !headLayer ? after : headSettings;
      const tiles = rebase(beforeTiles ?? {}, nextTiles ?? {}, headTiles ?? {}, [...path, 'tiles']);
      // Keep a deleted or converted layer as it is unless the creator edited its settings or added tiles to it.
      if (!headLayer && !settingsChanged && record(tiles) && Object.keys(tiles).length === 0) return head;
      if (next.kind === 'objects') return settings;
      return nextTiles === undefined && headTiles === undefined ? settings : { ...settings, tiles };
    }
    if (!record(head)) return next;
    const result = new Map(Object.entries(head));
    for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) {
      const had = Object.hasOwn(base, key);
      const has = Object.hasOwn(next, key);
      if (had === has && same(base[key], next[key])) continue;
      if (!has) result.delete(key);
      else if (!had) result.set(key, next[key]);
      else if (result.has(key)) result.set(key, rebase(base[key], next[key], result.get(key), [...path, key]));
      else if (!equal(base[key], next[key])) {
        const value = rebase(base[key], next[key], undefined, [...path, key]);
        if (value !== undefined) result.set(key, value);
      }
    }
    if (path.length === 0 && !equal([base.packAdapter, base.bounds], [next.packAdapter, next.bounds])) {
      for (const key of ['packAdapter', 'bounds']) {
        if (Object.hasOwn(next, key)) result.set(key, next[key]);
        else result.delete(key);
      }
    }
    return Object.fromEntries(result);
  };
  const result = rebase(sent, edited, saved);
  if (record(result) && record(result.layers) && record(result.objects) && record(edited) && record(edited.layers)) {
    let restoredLayers: Record<string, unknown> | undefined;
    let compatibleObjects: Record<string, unknown> | undefined;
    for (const [id, object] of Object.entries(result.objects)) {
      if (!record(object) || typeof object.layer !== 'string') continue;
      const resultLayer = (restoredLayers ?? result.layers)[object.layer];
      if (record(resultLayer) && resultLayer.kind === 'objects') continue;
      const layer = edited.layers[object.layer];
      const localObject = record(edited.objects) ? edited.objects[id] : undefined;
      if (record(layer) && layer.kind === 'objects' && equal(object, localObject)) {
        restoredLayers ??= { ...result.layers };
        restoredLayers[object.layer] = layer;
      } else {
        // A concurrent object cannot stay in a layer where the creator's tile edit kept the tiles kind.
        compatibleObjects ??= { ...result.objects };
        delete compatibleObjects[id];
      }
    }
    if (restoredLayers || compatibleObjects)
      return { ...result, layers: restoredLayers ?? result.layers, objects: compatibleObjects ?? result.objects } as T;
  }
  return result as T;
}

/** One writer per scene: a later edit starts from the revision returned by the preceding save. */
export class SceneAutosave<T> {
  private running: Promise<boolean> | undefined;
  private unconfirmed: Snapshot<T> | undefined;

  constructor(
    private readonly io: {
      read(): Snapshot<T> | undefined;
      canWrite?(): boolean;
      write(rev: number, doc: T, signal: AbortSignal): Promise<{ rev: number; doc: T }>;
      mayHaveSaved?(error: unknown): boolean;
      saved(sent: T, result: { rev: number; doc: T }): void;
      failed(): void;
    },
    private readonly timeoutMs = 15_000,
  ) {}

  get hasPendingWrite(): boolean {
    return this.running !== undefined || this.unconfirmed !== undefined;
  }

  flush(): Promise<boolean> {
    if (this.running) return this.running;
    this.running = Promise.resolve().then(async () => {
      try {
        for (;;) {
          const snapshot = this.unconfirmed ?? this.io.read();
          if (!snapshot || snapshot.doc === snapshot.saved) return true;
          if (this.io.canWrite?.() === false) return false;
          const abort = new AbortController();
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              abort.abort();
              reject(new Error('scene save timed out'));
            }, this.timeoutMs);
          });
          let result: { rev: number; doc: T };
          try {
            result = await Promise.race([this.io.write(snapshot.rev, snapshot.doc, abort.signal), timeout]);
          } catch (error) {
            // The server may have committed the write. Confirm it before saving later edits, including Undo.
            if (this.io.mayHaveSaved?.(error) !== false) this.unconfirmed = snapshot;
            throw error;
          } finally {
            clearTimeout(timer);
          }
          this.unconfirmed = undefined;
          this.io.saved(snapshot.doc, result);
        }
      } catch {
        this.io.failed();
        return false;
      } finally {
        this.running = undefined;
      }
    });
    return this.running;
  }
}
