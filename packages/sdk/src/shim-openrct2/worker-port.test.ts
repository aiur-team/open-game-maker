// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import { createOpenRCT2WorkerPort } from './worker-port.js';

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  send(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

const settings = { mute: false, volume: 0.5 } as PlayerSettings;
const files = [{ path: 'Data/g1.dat', blob: new Blob(['private']) }];

function fixture() {
  const worker = new FakeWorker();
  const canvas = {} as OffscreenCanvas;
  const port = createOpenRCT2WorkerPort({ createWorker: () => worker as unknown as Worker, canvas });
  const signal = new AbortController();
  const firstFrame = vi.fn();
  const failed = vi.fn();
  return { port, worker, canvas, signal, firstFrame, failed };
}

describe('OpenRCT2 worker port', () => {
  it('transfers the canvas and private files once, then forwards lifecycle and input', async () => {
    const { port, worker, canvas, signal, firstFrame, failed } = fixture();
    const start = port.start({ files, settings, paused: false, signal: signal.signal, firstFrame, failed });
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'start', canvas, files, settings, paused: false }, [
      canvas,
    ]);
    worker.send({ type: 'first-frame' });
    expect(firstFrame).toHaveBeenCalledOnce();
    worker.send({ type: 'started' });
    await start;
    const frame = { playerIndex: 0, actions: { move: true }, tick: 1, source: 'keyboard' } as ActionFrame;
    port.dispatchInput(frame);
    port.setVolume(settings);
    port.setPaused(true);
    expect(worker.postMessage.mock.calls.slice(1).map(([message]) => message.type)).toEqual([
      'input',
      'settings',
      'pause',
    ]);
    port.dispose();
    port.dispose();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.send({ type: 'disposed' });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });

  it('terminates and rejects startup on abort or worker failure without forwarding diagnostics', async () => {
    const aborted = fixture();
    const start = aborted.port.start({
      files,
      settings,
      paused: false,
      signal: aborted.signal.signal,
      firstFrame: aborted.firstFrame,
      failed: aborted.failed,
    });
    aborted.signal.abort();
    await expect(start).rejects.toMatchObject({ name: 'AbortError' });
    aborted.worker.send({ type: 'disposed' });
    expect(aborted.worker.terminate).toHaveBeenCalledOnce();

    const broken = fixture();
    const pending = broken.port.start({
      files,
      settings,
      paused: false,
      signal: broken.signal.signal,
      firstFrame: broken.firstFrame,
      failed: broken.failed,
    });
    broken.worker.send({ type: 'error', detail: 'private data' });
    await expect(pending).rejects.toThrow('OpenRCT2 worker failed');
    expect(broken.failed).toHaveBeenCalledOnce();
    expect(String(broken.failed.mock.calls[0]![0])).not.toContain('private data');
    expect(broken.worker.terminate).toHaveBeenCalledOnce();
  });

  it('never sends private files when worker creation races cancellation', async () => {
    const worker = new FakeWorker();
    const controller = new AbortController();
    const port = createOpenRCT2WorkerPort({
      canvas: {} as OffscreenCanvas,
      createWorker: () => {
        controller.abort();
        return worker as unknown as Worker;
      },
    });
    await expect(
      port.start({ files, settings, paused: false, signal: controller.signal, firstFrame: vi.fn(), failed: vi.fn() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe('OpenRCT2 worker shutdown', () => {
  it('requests native cleanup after an uncaught worker error', async () => {
    const { port, worker, signal, firstFrame, failed } = fixture();
    const start = port.start({ files, settings, paused: false, signal: signal.signal, firstFrame, failed });
    worker.send({ type: 'started' });
    await start;
    const event = { preventDefault: vi.fn() } as unknown as ErrorEvent;
    worker.onerror!(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(failed).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.send({ type: 'disposed' });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('requests cleanup when forwarding an input message throws', async () => {
    const { port, worker, signal, firstFrame, failed } = fixture();
    const start = port.start({ files, settings, paused: false, signal: signal.signal, firstFrame, failed });
    worker.send({ type: 'started' });
    await start;
    worker.postMessage.mockImplementationOnce(() => {
      throw new Error('uncloneable');
    });
    expect(() => port.dispatchInput({ playerIndex: 0, actions: {}, tick: 0, source: 'keyboard' })).toThrow();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    worker.send({ type: 'disposed' });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('forcibly terminates a worker that does not acknowledge cleanup', async () => {
    vi.useFakeTimers();
    try {
      const { port, worker, signal, firstFrame, failed } = fixture();
      const start = port.start({ files, settings, paused: false, signal: signal.signal, firstFrame, failed });
      worker.send({ type: 'started' });
      await start;
      port.dispose();
      expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
      expect(worker.terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(worker.terminate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
