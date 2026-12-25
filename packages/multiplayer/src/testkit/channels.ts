import type { ChannelSpec, SendRefusal } from '../channels.js';
import type { MultiplayerManifest } from '../manifest.js';

/** The module's own channels. */
export const INPUT = '$input';
export const SNAPSHOT = '$snapshot';
export const CHECK = '$check';

export function allChannels(manifest: MultiplayerManifest): ReadonlyMap<string, ChannelSpec> {
  const { play } = manifest;
  const steps = play.stepsPerSecond;
  const own: [string, ChannelSpec][] =
    play.way === 'shared-steps'
      ? [
          [INPUT, { delivery: 'reliable-ordered', maxBytes: 1_024, perSecond: steps * 2 }],
          [CHECK, { delivery: 'reliable-ordered', maxBytes: 128, perSecond: 10 }],
        ]
      : [
          [INPUT, { delivery: 'newest-wins', maxBytes: 4_096, perSecond: steps + 5 }],
          [SNAPSHOT, { delivery: 'newest-wins', maxBytes: 65_536, perSecond: play.snapshotsPerSecond + 5 }],
        ];
  return new Map([...Object.entries(manifest.channels), ...own]);
}

/** Size and rate of one sender's messages. The device asks it before it sends, and the room asks its own again. */
export class SendLimits {
  private readonly sent = new Map<string, number[]>();

  /** `seconds`: over how long the rate counts. The room allows for messages that a bad line delivers all at once. */
  constructor(
    private readonly channels: ReadonlyMap<string, ChannelSpec>,
    private readonly seconds: number,
  ) {}

  refusal(channel: string, bytes: number, nowMs: number): SendRefusal | undefined {
    const spec = this.channels.get(channel);
    if (!spec) return 'unknown-channel';
    if (bytes > spec.maxBytes) return 'too-large';
    const recent = (this.sent.get(channel) ?? []).filter((at) => at > nowMs - this.seconds * 1_000);
    this.sent.set(channel, recent);
    if (recent.length >= spec.perSecond * this.seconds) return 'too-fast';
    recent.push(nowMs);
    return undefined;
  }
}
