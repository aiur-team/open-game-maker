import { createResumeGate, pausableTimeout, type PauseSource } from '../shim-core/pausable-timeout.js';
import { createFreecivWorkerBridge, type FreecivWorkerBridge, type FreecivWorkerOptions } from './worker.js';
const RESTORE_PATH = '/wg/resume.sav.gz';
const MAX_INT32 = 2_147_483_647;
const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
export interface FreecivClientOptions extends Omit<FreecivWorkerOptions, 'files'> {
  /** Canvas attached to the game document. The pinned SDL build uses the ID `canvas`. */
  canvas: HTMLCanvasElement;
  /** The build-controlled classic client script, served from the game document's URL origin. */
  clientScriptUrl: string | URL;
  /** Trusted, unpacked files under /data or /wg. The combined limit includes restore bytes. */
  files: Readonly<Record<string, Uint8Array>>;
  /** Opaque save bytes from a compatible build. The caller controls provenance and compatibility. */
  restore?: Uint8Array;
  timeoutMs?: number;
}
export interface FreecivClientSession {
  /** Resolves after the initial call to main succeeds and, for restore, the first server socket handoff. */
  readonly started: Promise<void>;
  resize(width: number, height: number): void;
  /** Requests a snapshot once the client has connected to an active server worker. */
  requestSnapshot(): boolean;
  /** Reports when a previously started local server is no longer active. */
  serverExited(): boolean;
  /** Stops the worker. The owner must also discard the dedicated frame to stop the native client. */
  dispose(): void;
}

type FreecivClientModule = FreecivWorkerBridge['hooks'] & {
  canvas: HTMLCanvasElement;
  noInitialRun: true;
  wgSize?: [number, number] | null;
  FS?: {
    mkdirTree(path: string): void;
    writeFile(path: string, bytes: Uint8Array): void;
  };
  callMain?(args: string[]): number | void;
  onRuntimeInitialized(): void;
  onAbort(reason: unknown): void;
};

function isPositiveInt32(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= MAX_INT32;
}

function copyStartupFiles(
  files: Readonly<Record<string, Uint8Array>>,
  restore: Uint8Array | undefined,
  { maxFilesBytes, maxSaveBytes }: Pick<FreecivWorkerOptions, 'maxFilesBytes' | 'maxSaveBytes'>,
) {
  if (
    !Number.isSafeInteger(maxFilesBytes) ||
    maxFilesBytes < 1 ||
    !Number.isSafeInteger(maxSaveBytes) ||
    maxSaveBytes < 1
  ) {
    throw new Error('Invalid Freeciv byte limit');
  }
  if (
    restore !== undefined &&
    (!(restore instanceof Uint8Array) || !restore.byteLength || restore.byteLength > maxSaveBytes)
  ) {
    throw new Error('Invalid or oversized Freeciv startup save');
  }
  const entries = Object.entries(files);
  for (const [path, bytes] of entries) {
    if (
      (!path.startsWith('/data/') && !path.startsWith('/wg/')) ||
      path === RESTORE_PATH ||
      path.startsWith(`${RESTORE_PATH}/`) ||
      path.includes('\0') ||
      path.includes('\\') ||
      path
        .slice(1)
        .split('/')
        .some((part) => part === '' || part === '.' || part === '..') ||
      !(bytes instanceof Uint8Array)
    ) {
      throw new Error('Invalid Freeciv startup file');
    }
  }
  if (restore !== undefined) entries.push([RESTORE_PATH, restore]);
  let size = 0;
  for (const [, bytes] of entries) {
    size += bytes.byteLength;
    if (size > maxFilesBytes) throw new Error('Freeciv startup files exceed the configured limit');
  }
  return Object.fromEntries(entries.map(([path, bytes]) => [path, Uint8Array.from(bytes)]));
}

/** Launch the pinned Emscripten client once in a frame owned by the game. */
export function mountFreecivClient(options: FreecivClientOptions, pause?: PauseSource): FreecivClientSession {
  const { canvas, clientScriptUrl, timeoutMs = DEFAULT_STARTUP_TIMEOUT_MS, files, restore, ...workerOptions } = options;
  const document = canvas.ownerDocument;
  const frame = document.defaultView as (Window & { Module?: FreecivClientModule }) | null;
  if (!frame || 'Module' in frame) throw new Error('Freeciv requires an unused game frame');
  if (canvas.getRootNode() !== document) throw new Error('Freeciv canvas must be attached to the game document');
  const sdlCanvas = document.querySelector('#canvas');
  if (sdlCanvas && sdlCanvas !== canvas) throw new Error('Freeciv requires #canvas to identify the supplied canvas');
  const url = new URL(clientScriptUrl, document.baseURI);
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.origin !== frame.location.origin ||
    url.username ||
    url.password
  ) {
    throw new Error('Freeciv client script must be served from the game document origin');
  }
  if (!isPositiveInt32(timeoutMs)) throw new Error('Invalid Freeciv startup timeout');
  let startupFiles = copyStartupFiles(files, restore, workerOptions);
  const restoring = restore !== undefined;
  const args = restoring ? ['--file', RESTORE_PATH] : [];
  const script = document.createElement('script');
  let resolveStarted!: () => void;
  let rejectStarted!: (error: Error) => void;
  const started = new Promise<void>((resolve, reject) => {
    resolveStarted = resolve;
    rejectStarted = reject;
  });
  let state: 'loading' | 'starting' | 'started' | 'disposed' = 'loading';
  let serverStarted = false;
  let mainReturned = false;
  let stopTimer = () => {};
  const resume = createResumeGate(pause);
  let serverConnected = false;
  const bridge = createFreecivWorkerBridge({
    ...workerOptions,
    files: () => startupFiles,
    onError(error) {
      if (state === 'starting') stop(new Error('Freeciv client startup failed', { cause: error }));
      else workerOptions.onError(error);
    },
    onExit(code) {
      if (state === 'starting' && restoring && !serverConnected) {
        stop(new Error(`Freeciv server exited during startup with status ${code}`));
      } else {
        workerOptions.onExit?.(code);
      }
    },
  });
  function stop(error?: Error): void {
    if (state === 'disposed') return;
    const wasStarted = state === 'started';
    state = 'disposed';
    startupFiles = {};
    stopTimer();
    resume.dispose();
    script.onerror = null;
    script.remove();
    bridge.dispose();
    if (!wasStarted) rejectStarted(error ?? new Error('Freeciv client startup was disposed'));
    if (error) workerOptions.onError(error);
  }
  function finishStartup(): void {
    if (state !== 'starting' || !mainReturned || (restoring && !serverConnected)) return;
    state = 'started';
    stopTimer();
    script.onerror = null;
    resolveStarted();
  }
  const module: FreecivClientModule = {
    ...bridge.hooks,
    canvas,
    noInitialRun: true,
    wgStartServer(serverArgs) {
      if (state === 'loading' || !bridge.hooks.wgStartServer(serverArgs)) return false;
      serverStarted = true;
      // The worker is one-shot and already owns its copy of the files.
      startupFiles = {};
      return true;
    },
    wgStopServer() {
      if (state === 'starting' && serverStarted && restoring && !serverConnected) {
        stop(new Error('Freeciv server stopped during startup'));
      } else {
        bridge.hooks.wgStopServer();
      }
    },
    wgPipe: {
      connect(port) {
        const connection = bridge.hooks.wgPipe.connect(port);
        if (connection && !serverConnected) {
          serverConnected = true;
          finishStartup();
        }
        return connection;
      },
    },
    onRuntimeInitialized() {
      if (state !== 'loading' || resume.defer(() => module.onRuntimeInitialized())) return;
      state = 'starting';
      try {
        const { FS } = module;
        if (!FS || !module.callMain) throw new Error('Freeciv client runtime exports are missing');
        FS.mkdirTree('/wg');
        for (const [path, bytes] of Object.entries(startupFiles)) {
          FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
          FS.writeFile(path, bytes);
        }
        if (state !== 'starting') return;
        const status = module.callMain(args);
        if (typeof status === 'number' && status !== 0) throw new Error(`Freeciv client exited with status ${status}`);
      } catch (cause) {
        stop(new Error('Freeciv client startup failed', { cause }));
        return;
      }
      // Asyncify can return from callMain while the native client waits for the restore worker.
      mainReturned = true;
      finishStartup();
    },
    onAbort(cause) {
      stop(new Error('Freeciv client runtime aborted', { cause }));
    },
  };

  script.src = url.href;
  script.onerror = () => stop(new Error('Freeciv client script failed to load'));
  // SDL resolves #canvas for sizing and input independently of Module.canvas.
  if (canvas.id !== 'canvas') canvas.id = 'canvas';
  frame.Module = module;
  stopTimer = pausableTimeout(() => stop(new Error('Freeciv client startup timed out')), timeoutMs, pause);
  try {
    document.head.append(script);
  } catch (cause) {
    stop(new Error('Freeciv client script could not be attached', { cause }));
  }

  return {
    started,
    resize(width, height) {
      if (state === 'disposed' || width === 0 || height === 0) return;
      if (!isPositiveInt32(width) || !isPositiveInt32(height)) throw new Error('Invalid Freeciv viewport dimensions');
      module.wgSize = [width, height];
    },
    requestSnapshot: () => state === 'started' && serverConnected && bridge.requestSnapshot(),
    serverExited: () => serverStarted && bridge.hooks.wgServerExited(),
    dispose: () => stop(),
  };
}
