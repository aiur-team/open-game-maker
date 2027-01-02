import type { MultiplayerManifest } from '../manifest.js';
import type { Seat } from '../seats.js';
import { allChannels, SendLimits } from './channels.js';
import type { MemorySession } from './memory-session.js';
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

/** A device in the room. */
export interface Member {
  readonly seat: Seat | null;
  readonly session: MemorySession;
  connection: Connection;
  /** Its network is down until the lab brings it back. */
  offline: boolean;
  /** The next connection, while it is being made. */
  coming?: Connection;
  here: boolean;
  /** The sender's order of the newest message that went to this device, for each newest-wins value of each seat. */
  readonly newest: Map<string, number>;
  /** It has every message of the match, so others may copy from it. */
  complete: boolean;
}

export function disconnect(member: Member): void {
  member.connection.close();
  member.coming?.close();
  member.coming = undefined;
}
