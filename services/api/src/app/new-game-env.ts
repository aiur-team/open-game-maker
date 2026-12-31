// Where a new game's files come from and go, and a copy's back to its original.
export const newGameEnvSpec = {
  OGM_GAME_TEMPLATE_REF: { kind: 'string', default: 'game-2d@1' },
  OGM_NEW_GAME_OWN_REPOSITORY: { kind: 'bool', required: false },
  OGM_OFFERS_AS_COMMITS: { kind: 'string', required: false },
  // The one implementation repository this instance keeps its games in, as `owner/repository`.
  OGM_INSTANCE_REPO: { kind: 'string' },
} as const;
