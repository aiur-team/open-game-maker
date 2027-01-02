import type { MultiplayerManifest } from '../manifest.js';
import { allChannels, SendLimits } from './channels.js';
import { Line, type LinkQuality, type VirtualClock } from './network.js';

/** One connection between a device and the room in memory. */
export class Connection {
  readonly up: Line;
  readonly down: Line;
  readonly limits: SendLimits;
  open = true;

  constructor(
    manifest: MultiplayerManifest,
    readonly quality: LinkQuality,
    clock: VirtualClock,
    random: () => number,
  ) {
    this.up = new Line(clock, quality, random);
    this.down = new Line(clock, quality, random);
    this.limits = new SendLimits(allChannels(manifest), manifest.seats.max, 3);
  }

  close(): void {
    this.open = false;
    this.up.close();
    this.down.close();
  }
}
