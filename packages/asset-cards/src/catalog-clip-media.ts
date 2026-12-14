/** Build public references while keeping the private, same-pack media keys server-side. */
export function clipMedia(
  id: string,
  pack: string,
  clips: readonly { name: string; duration_s: number; loop?: boolean; thumb?: string; canonical?: string }[],
  uses: readonly string[],
  sourcePath: string | undefined,
): {
  clips: { name: string; duration_s: number; loop?: boolean; thumb?: string; canonical?: string }[];
  paths: (string | undefined)[];
} {
  const paths = clips.map(({ thumb }) =>
    thumb &&
    thumb.startsWith(`packs/${pack}/`) &&
    !thumb.includes('\\') &&
    !thumb.split('/').some((part) => part === '.' || part === '..')
      ? thumb
      : undefined,
  );
  return {
    clips: clips.map(({ name, duration_s, loop, canonical }, index) => ({
      name,
      duration_s,
      ...(loop === undefined ? {} : { loop }),
      ...(canonical === undefined ? {} : { canonical }),
      ...(paths[index] && uses.length && (uses.includes('in-game') || sourcePath)
        ? { thumb: `/api/catalog/assets/${encodeURIComponent(id)}/media/clip-thumb-${index}` }
        : {}),
    })),
    paths,
  };
}
