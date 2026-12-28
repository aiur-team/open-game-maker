import type { EnvName } from './names.js';

/** Where skills and set adapters come from. */
export const OGM_SKILL_ENV_NAMES: readonly EnvName[] = [
  { name: 'GM_SKILLS_DIR', unit: 'gm', kind: 'path', doc: 'platform skill-pack root used by gm skills sync' },
  {
    name: 'OGM_SHARED_REPO',
    unit: 'gm',
    kind: 'string',
    doc: "owner/name of the instance's shared repository; gm new takes set adapters from it before core",
  },
  {
    name: 'OGM_SHARED_DIR',
    unit: 'shared',
    kind: 'path',
    doc: "gm + api: checkout of the main of the instance's shared repository; its skills and preferences follow core's",
  },
  { name: 'OGM_EVAL_CORPUS', unit: 'gm', kind: 'path', doc: 'optional local reference-game corpus for skill evals' },
];
