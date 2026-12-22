/** Capitalize category labels while retaining existing internal capitals and acronyms. */
export function categoryTitle(label: string): string {
  return label
    .replace(/\b(?:2d|3d|hd|sfx|vfx|ui|rpg|ssi)\b/gi, (word) => word.toUpperCase())
    .replace(/(^|[\s/(-])\p{L}/gu, (initial) => initial.toUpperCase());
}
