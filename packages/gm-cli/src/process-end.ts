import process from 'node:process';

/** How long a finished command may take to end by itself, and then to hand over its last output. */
const END_MS = 3_000;
const FLUSH_MS = 1_000;

type Handle = {
  constructor?: { name?: string };
  pid?: number;
  spawnfile?: string;
  remoteAddress?: string;
  remotePort?: number;
};

/** What still keeps this process alive, by kind, with the other end of a socket and the name of a child. */
export function openHandles(): string[] {
  const own: unknown[] = [process.stdin, process.stdout, process.stderr];
  /* The public list has kinds only, and counts the output pipes. Node has no public way to the handles themselves. */
  const { _getActiveHandles } = process as unknown as { _getActiveHandles?: () => Handle[] };
  const handles = (_getActiveHandles?.call(process) ?? []).filter((handle) => !own.includes(handle));
  const named = handles.map((handle) => {
    const kind = handle.constructor?.name ?? 'handle';
    if (handle.spawnfile) return `${kind} ${handle.spawnfile} (pid ${handle.pid})`;
    return handle.remoteAddress ? `${kind} to ${handle.remoteAddress}:${handle.remotePort}` : kind;
  });
  const others = process.getActiveResourcesInfo().filter((kind) => !/^(?:Pipe|TCP|TTY|Process)\w*Wrap$/u.test(kind));
  return [...named, ...others];
}

/** Lets a command go on, and end with its own exit code, after whoever read its output has gone. */
export function outliveReader(): void {
  for (const stream of [process.stdout, process.stderr])
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
}

/**
 * For a command that has nothing left to do: when a handle keeps the process alive, names it and ends the process with
 * the command's exit code. Not for a command that serves or watches.
 */
export function endSoon(name: string, exitCode: number): void {
  const end = () => {
    process.stderr.write(
      `gm ${name} was done but did not end by itself; still open: ${openHandles().join(', ') || 'unknown'}\n`,
    );
    /* process.exit drops what a pipe has not taken yet, so wait for both, but not for a reader that is stuck. */
    setTimeout(() => process.exit(exitCode), FLUSH_MS);
    process.stdout.write('', () => process.stderr.write('', () => process.exit(exitCode)));
  };
  setTimeout(end, END_MS).unref();
}
