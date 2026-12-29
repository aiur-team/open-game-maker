import type { MultiplayerManifest } from '../manifest.js';
import type { Session } from '../session.js';
import type { LinkQuality } from './network.js';

export type JoinRefusal = 'room-full' | 'match-running' | 'version-mismatch';

export interface LabPlayer {
  readonly name: string;
  readonly session: Session;
  /** Breaks the connection the way a tunnel does: nobody says goodbye. */
  cut(): void;
  /** The connection works again. */
  restore(): void;
}

export type JoinAnswer =
  { readonly ok: true; readonly player: LabPlayer } | { readonly ok: false; readonly why: JoinRefusal };

export interface JoinOptions {
  readonly version?: number;
  readonly link?: LinkQuality;
}

/**
 * A room and its network under control of the checks. The kit brings one in memory; a shim or the live room can bring its
 * own and run the same checks, which is why everything here may take time.
 */
export interface Lab {
  join(name: string, options?: JoinOptions): Promise<JoinAnswer>;
  /** Lets time pass. */
  run(ms: number): Promise<void>;
  /** Calls `frame` 60 times a second while time passes. */
  onFrame(frame: () => void): void;
}

export interface LabOptions {
  readonly link?: LinkQuality;
  /** Another number gives other delays and losses, the same ones every time. */
  readonly seed?: number;
}

export type MakeLab = (manifest: MultiplayerManifest, options?: LabOptions) => Lab;
