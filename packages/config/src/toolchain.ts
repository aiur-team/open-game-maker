/** Allow only the host toolchain paths needed to run a package manager in an isolated subprocess. */
export function toolchainEnvironment(source: Record<string, string | undefined> = process.env) {
  return {
    PATH: source.PATH,
    COREPACK_HOME: source.COREPACK_HOME,
    XDG_CACHE_HOME: source.XDG_CACHE_HOME,
  };
}
