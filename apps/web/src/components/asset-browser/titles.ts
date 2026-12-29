const titles: Record<string, string> = {
  visual: 'Visual',
  audio: 'Audio',
  animation: 'Animation',
  vfx: 'VFX',
  pixel: 'Pixel art',
  lowpoly: 'Low poly',
  flat2d: '2D',
  hd: 'HD',
  sfx: 'SFX',
  ui: 'UI',
  smallscaleint: 'SSI (SmallScaleInt)',
};

/** What a category is called where the catalogue sends no name for it. */
export const titleOf = (id: string) =>
  titles[id] ?? id.replace(/-/g, ' ').replace(/^./, (initial) => initial.toUpperCase());
