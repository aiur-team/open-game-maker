// Where a new game's files come from and go, and a copy's back to its original.
export const newGameEnvSpec = {
  // A host file naming one QA test game whose first-playable child is built for real (New Game proof, #3256).
  OGM_QA_FIRST_PLAYABLE_FILE: { kind: 'path', required: false },
  OGM_GAME_TEMPLATE_REF: { kind: 'string', default: 'game-2d@1' },
  OGM_NEW_GAME_OWN_REPOSITORY: { kind: 'bool', required: false },
  OGM_OFFERS_AS_COMMITS: { kind: 'string', required: false },
  // The one implementation repository this instance keeps its games in, as `owner/repository`.
  OGM_INSTANCE_REPO: { kind: 'string' },
} as const;
