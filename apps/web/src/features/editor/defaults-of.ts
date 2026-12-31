import type { DesignDoc } from '@ogm/contracts/browser';

export type EditorBaseline = {
  rev: number;
  /** The branch's newest build, which these values are of. */
  buildId: string;
  doc: DesignDoc;
  overrides: string[];
  /** Whether players have a version at all. */
  released: boolean;
  /** Their version, when it is of this build. `keys` are the values it has of its own, apart from the build's. */
  live: { releaseId: string; version: string; doc: DesignDoc; keys: string[] } | null;
};

/** What the editor compares a setting with, and puts it back to: the version players have, else the build. */
export function defaultsOf(baseline: EditorBaseline | undefined, shipped: DesignDoc | undefined) {
  const live = baseline?.live;
  if (!baseline || !live)
    return { defaults: shipped, propertyDefaults: baseline?.doc, overrides: baseline?.overrides, liveKeys: undefined };
  /* A thing placed since the version keeps the values it was placed with. */
  const entities = { ...baseline.doc.entities, ...live.doc.entities };
  return {
    defaults: live.doc,
    propertyDefaults: { ...live.doc, entities },
    overrides: baseline.overrides.filter((key) => !live.keys.includes(key)),
    liveKeys: live.keys,
  };
}
