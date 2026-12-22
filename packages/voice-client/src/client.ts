import { startCapture, type CaptureHandle } from './audio/capture.js';
import { PcmPlayer, type PlaybackProgress } from './audio/playback.js';
import { takeMicrophone } from './microphone.js';
import {
  decode,
  encode,
  isServerFrame,
  type ClientFrameInput,
  type FrameOf,
  type ServerFrame,
  type ServerFrameType,
} from './wire.js';

export interface VoiceClientOptions {
  url: string;
  token: string | (() => Promise<string>);
  target: Record<string, unknown>;
  onLevel?: (level: number) => void;
  captureContext?: AudioContext;
  playbackContext?: AudioContext;
  /** The host may play replies from a separate, authenticated conversation. */
  playAgentAudio?: boolean;
  /** An external reply player can temporarily hold outgoing audio to prevent feedback. */
  shouldSendAudio?: () => boolean;
  /** A fresh token for the one reconnect after a dropped call; without it the first token is reused. */
  reconnectToken?: () => Promise<string>;
}

/** A dropped call (a voice host restart) gets one reconnect, tried until the host is back or this window ends. */
const RECONNECT_WINDOW_MS = 20_000;
const RECONNECT_RETRY_MS = 2_000;

export class VoiceClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'VoiceClientError';
  }
}

type FrameListener = (frame: ServerFrame) => void;

export class VoiceClient {
  private readonly listeners = new Map<ServerFrameType, Set<FrameListener>>();
  private readonly player: PcmPlayer;
  private socket: WebSocket | undefined;
  private startPromise: Promise<void> | undefined;
  private capture: CaptureHandle | undefined;
  private muted = false;
  private textEnabled = false;
  private startedAt: number | undefined;
  private stoppedAt: number | undefined;
  private ended = false;
  private endRequested = false;
  private reconnected = false;
  private startFailure: VoiceClientError | undefined;
  private preparedCapture: AudioContext | undefined;

  constructor(private readonly options: VoiceClientOptions) {
    this.preparedCapture = options.captureContext;
    this.player = new PcmPlayer(undefined, options.playbackContext);
  }

  startFromGesture(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.startPromise) return this.startPromise;

    this.startPromise = this.start().finally(() => {
      this.startPromise = undefined;
    });
    return this.startPromise;
  }

  private async start(): Promise<void> {
    takeMicrophone(this.handleMicrophoneTaken);
    this.ended = false;
    this.endRequested = false;
    this.reconnected = false;
    this.startFailure = undefined;
    this.muted = false;
    this.watchVisibility();
    const playbackReady = this.options.playAgentAudio === false ? Promise.resolve() : this.player.unlock();
    const preparedCapture = this.preparedCapture;
    this.preparedCapture = undefined;
    const captureReady = startCapture(
      (chunk) => this.sendAudio(chunk),
      this.options.onLevel,
      preparedCapture,
      () => {
        if (this.endRequested) return;
        this.startFailure = new VoiceClientError('mic_lost', 'Microphone disconnected. Try again.');
        this.emit({ v: 1, type: 'error', code: 'mic_lost', message: 'Microphone disconnected. Try again.' });
        this.end();
      },
    );

    try {
      const capture = await captureReady;
      if (this.endRequested) {
        capture.stop();
        await playbackReady.catch(() => undefined);
        if (this.startFailure) throw this.startFailure;
        return;
      }
      this.capture = capture;
      if (this.muted) capture.setMuted(true);
      await playbackReady;
      if (this.endRequested) {
        if (this.startFailure) throw this.startFailure;
        return;
      }
      const token = await this.token();
      if (this.endRequested) {
        if (this.startFailure) throw this.startFailure;
        return;
      }
      await this.connect(token);
      if (this.endRequested) {
        if (this.startFailure) throw this.startFailure;
        return;
      }
      this.startedAt = Date.now();
      this.stoppedAt = undefined;
      this.send({ type: 'start', target: this.options.target });
    } catch (error) {
      this.stopCapture();
      this.unwatchVisibility();
      if (this.startFailure) throw this.startFailure;
      if (this.endRequested) return;
      this.player.close();
      const mapped = this.startError(error);
      this.emit({ v: 1, type: 'error', code: mapped.code, message: mapped.message });
      throw mapped;
    }
  }

  end(): void {
    if (this.ended && !this.socket) return;
    this.endRequested = true;
    if (this.preparedCapture) void this.preparedCapture.close();
    this.preparedCapture = undefined;
    if (this.socket?.readyState === WebSocket.OPEN) this.send({ type: 'end' });
    this.ended = true;
    this.finishSession(true);
    this.emit({ v: 1, type: 'ended', reason: 'user_end' });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.capture?.setMuted(muted);
  }

  recoverMicrophone(): void {
    void this.capture?.recoverSource();
  }

  sendText(text: string): void {
    if (this.textEnabled) this.send({ type: 'text', text });
  }

  confirmDraft(draftId: string, editedText?: string): void {
    this.send({
      type: 'confirm_draft',
      draft_id: draftId,
      ...(editedText === undefined ? {} : { edited_text: editedText }),
    });
  }

  discardDraft(draftId: string): void {
    this.send({ type: 'discard_draft', draft_id: draftId });
  }

  on<K extends ServerFrameType>(type: K, listener: (frame: FrameOf<K>) => void): () => void {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener as FrameListener);
    this.listeners.set(type, listeners);
    return () => listeners.delete(listener as FrameListener);
  }

  /** How much of the reply audio has been heard; see `PcmPlayer.progress`. */
  playbackProgress(): PlaybackProgress | undefined {
    return this.player.progress();
  }

  minutes(): number {
    if (this.startedAt === undefined) return 0;
    return ((this.stoppedAt ?? Date.now()) - this.startedAt) / 60_000;
  }

  private connect(token: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = new URL(this.options.url);
      url.searchParams.set('token', token);
      const socket = new WebSocket(url);
      this.socket = socket;
      let opened = false;

      socket.addEventListener(
        'open',
        () => {
          opened = true;
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          if (!opened) {
            if (this.socket === socket) this.socket = undefined;
            reject(new VoiceClientError('socket_error', 'Voice connection failed.'));
          }
        },
        { once: true },
      );
      socket.addEventListener('message', (event) => this.receive(event));
      socket.addEventListener('close', (event) => {
        if (!opened) {
          if (this.socket === socket) this.socket = undefined;
          reject(
            event.code === 4401
              ? new VoiceClientError('unauthorized', 'Voice connection was not authorized.')
              : new VoiceClientError('socket_error', 'Voice connection was rejected.'),
          );
          return;
        }
        this.handleClose(socket, event.code);
      });
    });
  }

  private receive(event: MessageEvent): void {
    if (typeof event.data !== 'string') {
      this.emitInvalidFrame('Voice socket sent a non-text frame.');
      return;
    }

    try {
      const frame = decode(event.data);
      if (!isServerFrame(frame)) {
        this.emitInvalidFrame('Voice socket sent a client-only frame.');
        return;
      }
      this.handleFrame(frame);
    } catch (error) {
      this.emitInvalidFrame(error instanceof Error ? error.message : 'Invalid voice frame.');
    }
  }

  private handleFrame(frame: ServerFrame): void {
    if (frame.type === 'agent_audio' && this.options.playAgentAudio !== false) this.player.enqueue(frame);
    if (frame.type === 'interrupted') this.player.stop();
    if (frame.type === 'state') {
      const capabilities = (frame as Record<string, unknown>).capabilities;
      this.textEnabled =
        Boolean(capabilities) &&
        typeof capabilities === 'object' &&
        (capabilities as Record<string, unknown>).text === true;
    }
    if (frame.type === 'ended') {
      this.ended = true;
      this.finishSession(true);
    }
    this.emit(frame);
  }

  private handleClose(socket: WebSocket, code: number): void {
    if (this.socket !== socket) return;

    this.socket = undefined;
    if (code !== 4401 && !this.ended && !this.endRequested && !this.reconnected) {
      // The microphone keeps running and the caller keeps its transcript: only the socket and the agent are new.
      this.reconnected = true;
      this.player.stop();
      void this.reconnect();
      return;
    }
    this.finishSession(false);

    if (code === 4401) {
      this.emit({
        v: 1,
        type: 'error',
        code: 'unauthorized',
        message: 'Voice connection was not authorized.',
      });
    }

    if (!this.ended) {
      this.ended = true;
      this.emit({
        v: 1,
        type: 'ended',
        reason: this.endRequested ? 'user_end' : 'transport_lost',
      });
    }
  }

  private async reconnect(): Promise<void> {
    const deadline = Date.now() + RECONNECT_WINDOW_MS;
    for (;;) {
      try {
        const token = await (this.options.reconnectToken?.() ?? this.token());
        if (this.endRequested) return;
        await this.connect(token);
        if (this.endRequested) {
          this.finishSession(true);
          return;
        }
        this.send({ type: 'start', target: this.options.target });
        return;
      } catch (error) {
        if (this.endRequested) return;
        if (error instanceof VoiceClientError && error.code === 'session_expired') {
          this.emit({ v: 1, type: 'error', code: error.code, message: error.message });
          break;
        }
        if (Date.now() + RECONNECT_RETRY_MS > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_RETRY_MS));
        if (this.endRequested) return;
      }
    }
    this.finishSession(false);
    if (!this.ended) {
      this.ended = true;
      this.emit({ v: 1, type: 'ended', reason: 'transport_lost' });
    }
  }

  private sendAudio(dataBase64: string): void {
    if (this.muted || this.options.shouldSendAudio?.() === false) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.send({ type: 'audio', data_b64: dataBase64 });
    }
  }

  private token(): string | Promise<string> {
    return typeof this.options.token === 'string' ? this.options.token : this.options.token();
  }

  private send(frame: ClientFrameInput): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new VoiceClientError('not_connected', 'Voice socket is not connected.');
    }
    this.socket.send(encode(frame));
  }

  private emit(frame: ServerFrame): void {
    for (const listener of this.listeners.get(frame.type as ServerFrameType) ?? []) {
      listener(frame);
    }
  }

  private emitInvalidFrame(message: string): void {
    this.emit({ v: 1, type: 'error', code: 'invalid_frame', message });
  }

  private stopCapture(): void {
    this.capture?.stop();
    this.capture = undefined;
  }

  private finishTimer(): void {
    if (this.startedAt !== undefined && this.stoppedAt === undefined) this.stoppedAt = Date.now();
  }

  private finishSession(closeSocket: boolean): void {
    this.finishTimer();
    this.stopCapture();
    this.player.close();
    this.unwatchVisibility();
    if (!closeSocket) return;
    const socket = this.socket;
    this.socket = undefined;
    if (socket?.readyState === WebSocket.CONNECTING || socket?.readyState === WebSocket.OPEN) socket.close();
  }

  private readonly handleVisibility = () => {
    if (document.visibilityState === 'hidden') this.end();
  };

  private readonly handleMicrophoneTaken = () => this.end();

  private watchVisibility(): void {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.handleVisibility);
  }

  private unwatchVisibility(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.handleVisibility);
  }

  private startError(error: unknown): VoiceClientError {
    if (error instanceof VoiceClientError) return error;
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      return new VoiceClientError('mic_denied', 'Microphone permission denied.', { cause: error });
    }
    return new VoiceClientError('start_failed', 'Voice session could not start.', { cause: error });
  }
}
