/** Whether new offers are commits in git (#4912), with scenes, presets, fights, assets and code: OGM_OFFERS_AS_COMMITS. */
export const offersAsCommits = { on: false };

/** Only `true` turns them on. Any other value is off, and doesn't stop the API from starting. */
export const turnedOn = (setting: string | undefined): boolean => setting === 'true';
