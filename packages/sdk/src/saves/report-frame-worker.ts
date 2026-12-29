type Rect = [x: number, y: number, width: number, height: number];

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ReportFramePlan {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  covers: Bounds[];
  layers: {
    image: ImageBitmap;
    source: Rect;
    bounds: Bounds;
    opacity: number;
    background: string;
  }[];
}

// Like report encoding, use a blob worker so this also runs in bundled games and sandboxed previews.
const workerCode = `
function composite({ left, top, width, height, covers, layers }, scale, checkPixels) {
  const output = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = output.getContext('2d', { willReadFrequently: checkPixels && covers.length > 0 });
  if (!context) return null;
  context.imageSmoothingEnabled = checkPixels;
  let hasColor = false;
  for (const { image, source, bounds, opacity, background } of layers) {
    const x = (bounds.left - left) * scale;
    const y = (bounds.top - top) * scale;
    const w = (bounds.right - bounds.left) * scale;
    const h = (bounds.bottom - bounds.top) * scale;
    const backgroundLeft = Math.floor(x);
    const backgroundTop = Math.floor(y);
    context.globalAlpha = opacity;
    context.fillStyle = background;
    context.fillRect(
      backgroundLeft,
      backgroundTop,
      Math.ceil((bounds.right - left) * scale) - backgroundLeft,
      Math.ceil((bounds.bottom - top) * scale) - backgroundTop,
    );
    if (!checkPixels) {
      context.drawImage(image, ...source, x, y, w, h);
      continue;
    }
    const layer = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    const probe = layer.getContext('2d', { willReadFrequently: true });
    if (!probe) return null;
    probe.imageSmoothingEnabled = false;
    probe.drawImage(image, ...source, 0, 0, layer.width, layer.height);
    const pixels = probe.getImageData(0, 0, layer.width, layer.height).data;
    if (!pixels.some((value, index) => index % 4 === 3 && value !== 0)) continue;
    // A discarded WebGL buffer can be opaque black when alpha is disabled.
    const black = pixels[0] === 0 && pixels[1] === 0 && pixels[2] === 0 &&
      pixels.every((value, index) => value === pixels[index % 4]);
    hasColor ||= !black;
    context.drawImage(layer, x, y);
  }
  if (checkPixels && !hasColor) return null;

  context.globalAlpha = 1;
  context.fillStyle = '#000';
  for (const cover of covers) {
    context.fillRect(
      (cover.left - left) * scale - 1,
      (cover.top - top) * scale - 1,
      (cover.right - cover.left) * scale + 2,
      (cover.bottom - cover.top) * scale + 2,
    );
  }
  if (checkPixels && covers.length) {
    const { data } = context.getImageData(0, 0, output.width, output.height);
    if (data.every((value, index) => index % 4 === 3 || value === 0)) return null;
  }
  return output;
}

onmessage = ({ data: plan }) => {
  let result;
  try {
    const probeScale = Math.min(160 / plan.width, 90 / plan.height, 1);
    if (composite(plan, probeScale, true)) result = composite(plan, plan.scale, false)?.transferToImageBitmap();
    if (result) {
      postMessage(result, [result]);
      result = undefined;
    } else postMessage(null);
  } catch {
    // A layer with inaccessible pixels could obscure another layer. Omit the whole frame.
    postMessage(null);
  } finally {
    result?.close();
    for (const { image } of plan.layers) image.close();
  }
};`;

// One compositor for every still: WebKit frees a terminated worker only when a late garbage collection finds it, so a
// worker per still grew an iPad's page by ~100 MB a minute (#4335).
let compositor: { worker: Worker; url: string } | undefined;
let pending: Promise<unknown> | undefined;

/** Ends the shared compositor; the next still starts a new one. */
export function closeReportCompositor(): void {
  compositor?.worker.terminate();
  if (compositor) URL.revokeObjectURL(compositor.url);
  compositor = undefined;
}

function compose(plan: ReportFramePlan): Promise<ImageBitmap | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!compositor) {
      const url = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
      try {
        compositor = { worker: new Worker(url), url };
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      }
    }
    const { worker } = compositor;
    return new Promise<ImageBitmap | undefined>((resolve) => {
      // A stuck or broken worker is replaced: its late reply must not answer the next still.
      const fail = () => (compositor?.worker === worker && closeReportCompositor(), resolve(undefined));
      timer = setTimeout(fail, 5_000);
      worker.onmessage = ({ data }: MessageEvent<ImageBitmap | null>) => resolve(data ?? undefined);
      worker.onerror = worker.onmessageerror = fail;
      try {
        worker.postMessage(
          plan,
          plan.layers.map(({ image }) => image),
        );
      } catch {
        fail();
      }
    }).finally(() => clearTimeout(timer));
  } catch {
    closeReportCompositor();
    return Promise.resolve(undefined);
  }
}

/** Composites one still; stills wait their turn, as each reply has no id. */
export function composeReportFrame(plan: ReportFramePlan): Promise<ImageBitmap | undefined> {
  const next = pending ? pending.then(() => compose(plan)) : compose(plan);
  pending = next;
  void next.finally(() => {
    if (pending === next) pending = undefined;
  });
  return next;
}
