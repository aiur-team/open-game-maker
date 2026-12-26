export type ChunkOutput = { entryFileNames?: unknown; chunkFileNames?: unknown };
export type BundlerConfig = { output?: ChunkOutput | ChunkOutput[] };
export type ChunkBuildConfig = {
  build?: { assetsDir?: string; lib?: unknown; rollupOptions?: BundlerConfig; rolldownOptions?: BundlerConfig };
};
export type ConfigHookContext = { meta?: { rolldownVersion?: string } };

/*
 * Unhashed chunk names stop one changed entry from renaming every chunk that imports it; the platform caches files by
 * SHA-256 (cache-plan / CDN files.json), and the `.chunk.js` suffix avoids substring collisions with `*.json` rewrites.
 */
export function applyStableChunkNames(config: ChunkBuildConfig, useRolldown: boolean): void {
  const build = (config.build ??= {});
  if (build.lib) return;
  const dir = build.assetsDir === undefined ? 'assets' : build.assetsDir.replace(/^\/+|\/+$/gu, '');
  const pattern = dir ? `${dir}/[name].chunk.js` : '[name].chunk.js';
  const fill = (output: ChunkOutput | undefined): ChunkOutput => ({
    ...output,
    ...(output?.entryFileNames === undefined ? { entryFileNames: pattern } : {}),
    ...(output?.chunkFileNames === undefined ? { chunkFileNames: pattern } : {}),
  });
  const key = build.rolldownOptions
    ? 'rolldownOptions'
    : build.rollupOptions
      ? 'rollupOptions'
      : useRolldown
        ? 'rolldownOptions'
        : 'rollupOptions';
  const bundler = (build[key] = { ...build[key] });
  bundler.output = Array.isArray(bundler.output) ? bundler.output.map(fill) : fill(bundler.output);
}

export function stableChunkConfig(
  this: ConfigHookContext | void,
  userConfig: ChunkBuildConfig,
  env: { command: string },
): void {
  if (env.command === 'build') applyStableChunkNames(userConfig, Boolean(this?.meta?.rolldownVersion));
}

export function withStableChunkNames<T extends object>(
  plugin: T,
): T & { config(this: ConfigHookContext | void, userConfig: ChunkBuildConfig, env: { command: string }): void } {
  return { ...plugin, config: stableChunkConfig };
}
