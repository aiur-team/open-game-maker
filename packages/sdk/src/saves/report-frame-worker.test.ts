// @vitest-environment node
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { closeReportCompositor, composeReportFrame, type ReportFramePlan } from './report-frame-worker.js';

afterEach(() => {
  closeReportCompositor();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function workerWithReadbacks(...readbacks: (() => number[])[]) {
  const fills = vi.fn();
  const bitmap = { close: vi.fn() };
  const output = vi.fn(() => bitmap);
  const post = vi.fn();
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      return {
        drawImage: vi.fn(),
        fillRect: fills,
        getImageData: () => ({ data: readbacks.shift()!() }),
      };
    }
    transferToImageBitmap = output;
  }
  class Worker {
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
    constructor(private readonly url: string) {}
    terminate() {}
    async postMessage(plan: ReportFramePlan) {
      try {
        const context = {
          onmessage: undefined as ((event: { data: ReportFramePlan }) => void) | undefined,
          OffscreenCanvas: Canvas,
          postMessage: (data: unknown, transfer?: unknown[]) => {
            post(data, transfer);
            this.onmessage?.({ data });
          },
        };
        runInNewContext(await (await fetch(this.url)).text(), context);
        context.onmessage!({ data: plan });
      } catch {
        this.onerror?.();
      }
    }
  }
  vi.stubGlobal('Worker', Worker);
  return { fills, bitmap, output, post };
}

function makePlan(): ReportFramePlan {
  return {
    left: 0,
    top: 0,
    width: 320,
    height: 180,
    scale: 2,
    covers: [{ left: 20, top: 30, right: 30, bottom: 45 }],
    layers: [
      {
        image: { close: vi.fn() } as unknown as ImageBitmap,
        source: [0, 0, 320, 180],
        bounds: { left: 0, top: 0, right: 320, bottom: 180 },
        opacity: 1,
        background: 'transparent',
      },
    ],
  };
}

const colored = () => [255, 0, 0, 255];

it('transfers the full bitmap only after masking the readable frame', async () => {
  const { fills, bitmap, post } = workerWithReadbacks(colored, colored);
  const plan = makePlan();

  expect(await composeReportFrame(plan)).toBe(bitmap);
  expect(fills).toHaveBeenLastCalledWith(39, 59, 22, 32);
  expect(post).toHaveBeenCalledWith(bitmap, [bitmap]);
  expect(bitmap.close).not.toHaveBeenCalled();
  expect(plan.layers[0]!.image.close).toHaveBeenCalledOnce();
});

it('omits the whole frame if a foreground bitmap read fails', async () => {
  const { output, post } = workerWithReadbacks(colored, () => {
    throw new Error('readback unavailable');
  });
  const plan = makePlan();
  plan.layers.push({ ...plan.layers[0]!, image: { close: vi.fn() } as unknown as ImageBitmap });

  expect(await composeReportFrame(plan)).toBeUndefined();
  expect(output).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith(null, undefined);
  for (const { image } of plan.layers) expect(image.close).toHaveBeenCalledOnce();
});

it.each([
  { label: 'discarded opaque black', readbacks: [() => [0, 0, 0, 255]] },
  { label: 'fully masked', readbacks: [colored, () => [0, 0, 0, 255]] },
])('omits a $label frame', async ({ readbacks }) => {
  const { output, post } = workerWithReadbacks(...readbacks);

  expect(await composeReportFrame(makePlan())).toBeUndefined();
  expect(output).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith(null, undefined);
});

it('terminates pixel validation that stops responding, and starts afresh after it', async () => {
  vi.useFakeTimers();
  const workers: { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal('Worker', function () {
    workers.push({ postMessage: vi.fn(), terminate: vi.fn() });
    return workers.at(-1);
  });

  const pending = composeReportFrame(makePlan());
  expect(workers[0]!.postMessage).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5_000);

  expect(await pending).toBeUndefined();
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  void composeReportFrame(makePlan());
  await vi.advanceTimersByTimeAsync(0);
  expect(workers).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(5_000);
});

// WebKit frees a terminated worker only when a late garbage collection finds it: one worker per still grew an iPad's
// page by ~100 MB a minute (#4335).
it('composes every still in one worker that stays alive', async () => {
  const made = vi.fn();
  const terminate = vi.fn();
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: unknown }) => void;
      constructor() {
        made();
      }
      terminate = terminate;
      postMessage() {
        queueMicrotask(() => this.onmessage?.({ data: null }));
      }
    },
  );

  for (let still = 0; still < 3; still++) await composeReportFrame(makePlan());

  expect(made).toHaveBeenCalledOnce();
  expect(terminate).not.toHaveBeenCalled();
});
