export type ChunkOutput = { entryFileNames?: unknown; chunkFileNames?: unknown };
export type BundlerConfig = { output?: ChunkOutput | ChunkOutput[] };
export type ChunkBuildConfig = {
  build?: {
    assetsDir?: string;
    lib?: unknown;
    ssr?: unknown;
    rollupOptions?: BundlerConfig;
    rolldownOptions?: BundlerConfig;
  };
};
/* `object`, because Vite 7 types a `meta` without `rolldownVersion` and refuses the plugin otherwise. */
export type ConfigHookContext = { meta?: object };

/*
 * Unhashed chunk names stop one changed entry from renaming every chunk that imports it; a name says nothing about
 * the content, so every address and cache of a game file must carry the build id or the file's SHA-256 (cache-plan / CDN
 * files.json). The `.chunk.js` suffix avoids substring collisions with `*.json` rewrites.
 */
export function applyStableChunkNames(config: ChunkBuildConfig, useRolldown: boolean): void {
  const build = (config.build ??= {});
  if (build.lib || build.ssr) return;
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
  if (env.command !== 'build') return;
  applyStableChunkNames(userConfig, Boolean((this?.meta as { rolldownVersion?: string } | undefined)?.rolldownVersion));
}

export function withStableChunkNames<T extends object>(
  plugin: T,
): T & { config(this: ConfigHookContext | void, userConfig: ChunkBuildConfig, env: { command: string }): void } {
  return { ...plugin, config: stableChunkConfig };
}
