/** Find a named descriptor passed by systemd to this process, without persisting activation variables in env files. */
export function systemdSocketFd(
  name: string,
  pid: number = process.pid,
  source: Record<string, string | undefined> = process.env,
): number | undefined {
  const count = Number(source.LISTEN_FDS);
  const index = (source.LISTEN_FDNAMES ?? '').split(':').indexOf(name);
  if (Number(source.LISTEN_PID) !== pid || !Number.isInteger(count) || index < 0 || index >= count) return undefined;
  return 3 + index;
}
