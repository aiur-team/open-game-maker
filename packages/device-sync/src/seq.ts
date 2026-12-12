import { devicePath, type DevicePlatform } from './platform.js';

const reservationSize = 16;

/** Persists the reserved ceiling before returning any sequence from that block. */
export class SeqAllocator {
  private constructor(
    private readonly platform: DevicePlatform,
    private readonly path: string,
    private ceiling: number,
    private next: number,
  ) {}

  static open(platform: DevicePlatform): SeqAllocator {
    const data = devicePath(platform.root, 'data');
    const path = devicePath(data, 'seq');
    const stored = platform.fs.readText(path);
    const ceiling = stored === null ? 0 : Number(stored);
    if ((stored !== null && !/^(?:0|[1-9][0-9]*)\n?$/.test(stored)) || !Number.isSafeInteger(ceiling) || ceiling < 0) {
      throw new Error('Invalid device sequence reservation');
    }
    platform.fs.mkdirp(data);
    const reserved = stored === null ? reservationSize : ceiling;
    if (stored === null) platform.fs.writeAtomic(path, String(reserved));
    return new SeqAllocator(platform, path, reserved, ceiling + 1);
  }

  allocate(): number {
    const next = this.next;
    if (!Number.isSafeInteger(next)) throw new RangeError('Device sequence exhausted');
    if (next > this.ceiling) {
      const ceiling = Math.min(this.ceiling + reservationSize, Number.MAX_SAFE_INTEGER);
      this.platform.fs.writeAtomic(this.path, String(ceiling));
      this.ceiling = ceiling;
    }
    this.next += 1;
    return next;
  }
}
