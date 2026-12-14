/** The emulator's battery save file, as the core sees it. */
export interface SramFile {
  /** Write bytes to the save file the core reads when the game starts. */
  write(bytes: Uint8Array): void;
  /** Flush the running core's battery RAM to its save file and read it back, or null when there is none. */
  flush(): Uint8Array | null;
  /** Reload the save file into the running core and restart the game so the ROM reads it. */
  reload(): void;
}

/**
 * Battery SRAM held for OGM saves. A restored save is written to the core's save file before the game
 * starts; afterwards the store follows the file so every OGM save carries the ROM's latest bytes.
 */
export function createSramStore() {
  let bytes: Uint8Array | null = null;
  let file: SramFile | undefined;
  let running = false;
  let pendingObservation = false;
  const readLive = (): boolean => {
    if (!running || !file) return false;
    const next = file.flush();
    // Before the core sizes the save it flushes an unwritten buffer; that is no save yet.
    if (!next || blank(next) || (bytes && equal(bytes, next))) return false;
    bytes = next;
    return true;
  };
  const observe = () => {
    if (readLive()) pendingObservation = true;
  };
  return {
    /** Connect the core's save file before the game starts, writing any restored save to it. */
    attach(next: SramFile): void {
      file = next;
      if (bytes) file.write(bytes);
    },
    started(): void {
      running = file !== undefined;
    },
    /** Read the running core's SRAM and consume changes observed since the last checkpoint. */
    refresh(): boolean {
      const changed = readLive() || pendingObservation;
      pendingObservation = false;
      return changed;
    },
    /** Consume the observation only if the sent save includes those bytes. */
    acknowledgeObservation(saved: string | null): void {
      if (saved === (bytes ? encode(bytes) : null)) pendingObservation = false;
    },
    /** Snapshot the latest SRAM for an editor operation. */
    snapshot(): Uint8Array | null {
      observe();
      return bytes?.slice() ?? null;
    },
    /** Replace battery data and restart so the ROM reads the new bytes. */
    replace(next: Uint8Array): void {
      bytes = next.slice();
      file?.write(bytes);
      if (running) file?.reload();
      pendingObservation = false;
    },
    /** Restart the core with its current battery data. */
    restart(): void {
      if (running) file?.reload();
    },
    /** Base64 SRAM for `save.write`, or null before the game has saved anything. */
    data(): string | null {
      observe();
      return bytes ? encode(bytes) : null;
    },
    restore(data: string | null): void {
      if (data === null) return;
      const restored = decode(data);
      if (bytes && equal(bytes, restored)) return;
      bytes = restored;
      file?.write(bytes);
      if (running) file?.reload();
      pendingObservation = false;
    },
  };
}

function blank(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte === 0 || byte === 0xff);
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

function encode(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

function decode(data: string): Uint8Array {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}
