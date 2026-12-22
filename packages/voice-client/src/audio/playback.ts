import { isRecordingSession } from './session.js';

export interface PcmFrame {
  format: string;
  data_b64: string;
}

/** Seconds of the current run of reply audio that have played, out of the seconds received so far. */
export interface PlaybackProgress {
  played: number;
  received: number;
}

type ContextFactory = () => AudioContext;

// A shorter silence is a late frame in the same reply, not the end of it.
const RUN_GAP_SECONDS = 1.5;

const PCM_RATES = new Map([
  ['pcm_16000', 16_000],
  ['pcm_24000', 24_000],
  ['pcm_44100', 44_100],
]);

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function preferPlaybackSession() {
  const audioSession = (
    navigator as Navigator & {
      audioSession?: { type: string };
    }
  ).audioSession;
  try {
    // An open microphone needs 'play-and-record'; Safari plays that through the speaker too.
    if (audioSession && !isRecordingSession()) audioSession.type = 'playback';
  } catch {
    // Some browsers expose a read-only draft of the Audio Session API.
  }
}

export class PcmPlayer {
  private context: AudioContext | undefined;
  private current: AudioBufferSourceNode | undefined;
  private readonly queue: PcmFrame[] = [];
  private run: (PlaybackProgress & { startedAt: number; idleSince?: number }) | undefined;

  constructor(
    private readonly contextFactory: ContextFactory = () => new AudioContext(),
    preparedContext?: AudioContext,
  ) {
    this.context = preparedContext;
  }

  async unlock(): Promise<void> {
    preferPlaybackSession();
    const context = this.getContext();
    await context.resume();
    const source = context.createBufferSource();
    source.buffer = context.createBuffer(1, 1, 22_050);
    source.connect(context.destination);
    source.start();
  }

  enqueue(frame: PcmFrame): void {
    const rate = PCM_RATES.get(frame.format);
    if (!rate) return;
    if (this.runEnded()) this.run = undefined;
    this.run ??= { played: 0, received: 0, startedAt: 0 };
    const padding = frame.data_b64.endsWith('==') ? 2 : frame.data_b64.endsWith('=') ? 1 : 0;
    this.run.received += ((frame.data_b64.length * 3) / 4 - padding) / 2 / rate;
    this.queue.push(frame);
    if (!this.current) this.playNext();
  }

  /**
   * Progress through the audio since replies last fell silent; wire turn ids don't reliably match audio to captions.
   * Undefined when nothing has been playing, or the context never got to play it. An interrupted context holds its place.
   */
  progress(): PlaybackProgress | undefined {
    if (!this.run || !this.context || this.runEnded()) return undefined;
    const current = this.current ? this.context.currentTime - this.run.startedAt : 0;
    const played = this.run.played + current;
    if (this.context.state !== 'running' && played === 0) return undefined;
    return { played, received: this.run.received };
  }

  stop(): void {
    this.queue.length = 0;
    this.run = undefined;
    if (this.current) {
      try {
        this.current.stop();
      } catch {
        // It may already have ended between the state check and stop().
      }
    }
    this.current = undefined;
  }

  close(): void {
    this.stop();
    if (this.context) void this.context.close();
    this.context = undefined;
  }

  private getContext(): AudioContext {
    this.context ??= this.contextFactory();
    return this.context;
  }

  private playNext(): void {
    const frame = this.queue.shift();
    if (!frame) return;
    const rate = PCM_RATES.get(frame.format);
    if (!rate) {
      this.playNext();
      return;
    }

    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(frame.data_b64);
    } catch {
      this.playNext();
      return;
    }
    if (bytes.byteLength % 2 !== 0) {
      this.playNext();
      return;
    }

    const context = this.getContext();
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
    const buffer = context.createBuffer(1, samples.length, rate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      channel[index] = samples[index]! / 32_768;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => {
      if (this.current === source) {
        this.current = undefined;
        if (this.run) this.run.played += buffer.duration;
        this.playNext();
        if (!this.current && this.run) this.run.idleSince = context.currentTime;
      }
    };
    this.current = source;
    if (this.run) {
      this.run.startedAt = context.currentTime;
      delete this.run.idleSince;
    }
    source.start();
  }

  private runEnded(): boolean {
    const idleSince = this.run?.idleSince;
    return idleSince !== undefined && this.getContext().currentTime - idleSince > RUN_GAP_SECONDS;
  }
}
