type Mode = 'playing' | 'paused' | 'flushing' | 'sleeping' | 'crashed';
type Reason = 'lid' | 'power' | 'quit';

export const SUSPEND_DEADLINE_MS = 250;

interface Flush {
  reason: Reason;
  started: number;
  id?: string;
  persist?: () => void;
}

export function createMiniLifecycle(options: {
  now: () => number;
  send: (type: 'lifecycle.pause' | 'lifecycle.resume' | 'lifecycle.suspend') => string | undefined;
  freeze: (frozen: boolean) => void;
  setTargetFps: (fps: number) => void;
  render: (mode: Mode) => void;
  exit: () => void;
  log: (message: string) => void;
  saveError: (error: unknown) => void;
}) {
  let mode: Mode = 'playing';
  let latestLid = 1;
  let pending: Flush | undefined;

  function setMode(next: Mode) {
    mode = next;
    options.freeze(next !== 'playing');
    options.render(next);
  }

  function finish(timedOut: boolean) {
    const completed = pending;
    if (!completed) return;
    pending = undefined;
    if (timedOut) options.log(`suspend: game did not ack in ${SUSPEND_DEADLINE_MS} ms`);
    else if (!completed.persist) options.log('suspend: acknowledged without a new save');
    else {
      try {
        completed.persist();
        options.log(`suspend: flushed in ${Math.round(options.now() - completed.started)} ms`);
      } catch (error) {
        options.saveError(error);
      }
    }
    if (completed.reason === 'quit') return options.exit();
    options.send('lifecycle.pause');
    const sleep = completed.reason !== 'lid' || latestLid === 0;
    setMode(sleep ? 'sleeping' : 'paused');
    if (sleep) options.setTargetFps(2);
  }

  function flush(reason: Reason) {
    if (pending || mode === 'sleeping' || mode === 'crashed') return;
    pending = { reason, started: options.now() };
    setMode('flushing');
    pending.id = options.send('lifecycle.suspend');
    if (!pending.id) finish(false);
  }

  return {
    mode: () => mode,
    pause() {
      if (mode !== 'playing') return;
      options.send('lifecycle.pause');
      setMode('paused');
    },
    resume() {
      if (mode !== 'paused') return;
      options.send('lifecycle.resume');
      setMode('playing');
    },
    flush,
    capture(persist: () => void, isSuspendSnapshot: boolean) {
      if (pending) {
        if (isSuspendSnapshot && options.now() - pending.started < SUSPEND_DEADLINE_MS) pending.persist = persist;
      } else if (mode === 'playing' || (mode === 'paused' && !isSuspendSnapshot)) {
        persist();
      }
    },
    acknowledge(replyTo: string | undefined) {
      if (!pending || !replyTo || pending.id !== replyTo) return;
      finish(options.now() - pending.started >= SUSPEND_DEADLINE_MS);
    },
    lid(value: number | null) {
      if ((value !== 0 && value !== 1) || value === latestLid) return;
      latestLid = value;
      if (value === 0) flush('lid');
      else if (mode === 'sleeping') {
        options.setTargetFps(60);
        setMode('paused');
      }
    },
    wake() {
      if (mode !== 'sleeping' || latestLid === 0) return;
      options.setTargetFps(60);
      setMode('paused');
    },
    poll() {
      if (pending && options.now() - pending.started >= SUSPEND_DEADLINE_MS) finish(true);
    },
    crash() {
      pending = undefined;
      options.setTargetFps(60);
      setMode('crashed');
    },
    reset() {
      pending = undefined;
      options.setTargetFps(60);
      setMode('playing');
    },
  };
}
