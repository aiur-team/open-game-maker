import { controlDeclSchema, type ControlDecl, type GameManifest } from '@ogm/contracts/browser';

/** The controls a game's manifest declares, without malformed or repeated ones. */
export function manifestControls(manifest: GameManifest): ControlDecl[] {
  const value = (manifest as GameManifest & { controls?: unknown }).controls;
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((candidate) => {
    const parsed = controlDeclSchema.safeParse(candidate);
    if (!parsed.success || seen.has(parsed.data.id)) return [];
    seen.add(parsed.data.id);
    return [parsed.data];
  });
}
