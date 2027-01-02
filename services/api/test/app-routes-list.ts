/** What app-routes.test.ts allows. Files are those of apps/web/src. */

/** Parts of the app that only makers and administrators use. They may ask the home server for anything, except in the files that homeOnly names. */
export const makersAreas: Readonly<Record<string, string>> = {
  'components/asset-browser/': 'asset library',
  'features/aiur/': 'chat of a running task',
  'features/build-chat/': 'chat about a game',
  'features/commands-inbox/': 'tasks that wait for an answer',
  'features/editor/library/': 'editor',
  'features/editor/place/': 'editor',
  'features/editor/saved.ts': 'editor',
  'features/editor/scenes/': 'editor',
  'features/energy/': 'limits and resources',
  'features/executor-thread/': 'chat with the executor',
  'features/scope-chat/': 'New Game',
  'features/worker-builds/': 'tasks and reviews',
  'routes/admin/': 'administration',
  'routes/external-game/': 'imported games',
  'routes/game/asset-scope/': 'assets of a game',
  'routes/game/merge/': 'versions',
  'routes/game/versions/': 'versions',
  'routes/live/': 'previews of running work',
  'routes/new/': 'New Game',
  'routes/review/': 'reviews',
  'routes/review-play-test/': 'reviews',
};

/**
 * Requests that only the home server answers, in files that the screens of players use too. Each is sent for a maker
 * only, or the screen does without the answer.
 */
export const homeOnly: Readonly<Record<string, { why: string; asks: readonly string[] }>> = {
  'features/game-menu/family/ForkCheckNote.tsx': {
    why: 'forks: asked only once the list of forks has arrived, which production does not answer (#5279)',
    asks: ['GET /api/v1/games/*/fork-check'],
  },
  'features/game-menu/family/ForkDetails.tsx': { why: 'forks', asks: ['POST /api/v1/budget/estimate'] },
  'features/game-menu/family/ForksTool.tsx': {
    why: 'copying a game and offering changes back',
    asks: [
      'GET /api/v1/games/*/offerable',
      'POST /api/v1/games/*/fork',
      'POST /api/v1/games/*/offers/*/decline',
      'POST /api/v1/games/*/offers/*/take',
    ],
  },
  'features/game-menu/family/GameTools.tsx': {
    why: 'imported games, for who manages one',
    asks: ['GET /api/v1/games/*/external-source'],
  },
  'features/game-menu/family/OfferBack.tsx': {
    why: 'forks',
    asks: ['GET /api/v1/games/*/offerable/*', 'POST /api/v1/games/*/offers'],
  },
  'features/game-menu/family/WhoCanPlay.tsx': { why: 'who may play a game', asks: ['PATCH /api/v1/games/*'] },
  'lib/notify/original-update.ts': {
    why: 'an imported game has an update: only the home server looks for one and sends the notice',
    asks: ['POST /api/v1/games/*/upstream-update/answer'],
  },
  'routes/catalogue-detail/flag.ts': {
    why: "a maker's note about an asset",
    asks: [
      'GET /api/v1/games/*/workers',
      'POST /api/v1/games/*/tickets/*/conversation',
      'POST /api/v1/me/executor/thread/messages',
    ],
  },
  'features/commands-inbox/commands.ts': {
    why: 'tasks that wait for an answer; a player who asks gets none and sees nothing',
    asks: [
      'GET /api/v1/games/*/commands',
      'GET /api/v1/me/commands',
      'GET /api/v1/me/core-commands',
      'POST /api/v1/games/*/commands/*/answer',
    ],
  },
  'routes/review/previews.ts': {
    why: 'previews, which only the home server has: on production the tile is not shown (which-server-answers.md)',
    asks: ['GET /api/v1/games/*/previews'],
  },
  'features/creator-analytics/api.ts': {
    why: 'the numbers of a game, for who made it',
    asks: [
      'GET /api/v1/games/*/analytics/attempts',
      'GET /api/v1/games/*/analytics/funnel',
      'GET /api/v1/games/*/analytics/overview',
    ],
  },
  'features/editor/api.ts': {
    why: "the editor and a maker's draft; without a draft a game opens its released version",
    asks: [
      'GET /api/v1/games/*/branches/*/design',
      'DELETE /api/v1/games/*/branches/*/lease',
      'GET /api/v1/games/*/branches/*/editor/baseline',
      'GET /api/v1/games/*/branches/*/transactions',
      'GET /api/v1/games/*/editor/fallback',
      'GET /api/v1/games/*/editor/previews',
      'GET /api/v1/games/*/editor/scenes',
      'GET /api/v1/games/*/editor/scenes/*',
      'GET /api/v1/games/*/editor/stage',
      'GET /api/v1/games/*/previews/*/design',
      'GET /api/v1/games/*/scenery/source',
      'GET /api/v1/jobs',
      'POST /api/v1/games/*/branches/*/editor/instance-count/reset',
      'POST /api/v1/games/*/branches/*/lease',
      'POST /api/v1/games/*/branches/*/lease/heartbeat',
      'POST /api/v1/games/*/branches/*/transactions',
      'POST /api/v1/games/*/editor/scenes/*',
      'POST /api/v1/games/*/editor/scenes/*/revisions',
    ],
  },
  'features/editor/design-api.ts': {
    why: 'the history of the editor',
    asks: ['GET /api/v1/games/*/branches/*/transactions'],
  },
  'features/editor/palette-thumbnails.ts': {
    why: 'pictures in the editor',
    asks: ['* /api/v1/artifacts/media/d/*/*/*', '* /api/v1/artifacts/media/p/*/*/*/*'],
  },
  'features/game-menu/file-bug.ts': {
    why: "the replay of a maker's own report, added to its repair",
    asks: ['POST /api/v1/jobs/*/chat'],
  },
  'features/game-menu/useReviewDismissal.ts': {
    why: 'reviews',
    asks: ['POST /api/v1/games/*/previews/*/*/dismiss', 'POST /api/v1/games/*/review-rounds/*/dismiss'],
  },
  'features/game-menu/useTaskImages.ts': { why: 'tasks', asks: ['GET /api/v1/games/*/tickets/*/detail'] },
  'features/game-menu/useTaskListData.ts': { why: 'tasks', asks: ['GET /api/v1/jobs/*'] },
  'features/game-menu/useTaskScopeData.ts': {
    why: 'tasks',
    asks: ['GET /api/v1/games/*/review-rounds', 'GET /api/v1/games/*/reviews'],
  },
  'features/game-menu/useTasks.ts': { why: 'tasks', asks: ['GET /api/v1/me/tasks'] },
  'features/room/RoomLayer.tsx': {
    why: 'the name of the version that a room plays; without it the room shows its id',
    asks: ['GET /api/v1/games/*/branches/*'],
  },
  'lib/api/agents.ts': {
    why: "a maker's agents, which sign in on the home server",
    asks: [
      'DELETE /api/v1/me/agents/*',
      'GET /api/v1/agents/sign-ins/*',
      'GET /api/v1/me/agents',
      'POST /api/v1/agents/sign-ins/*/approve',
      'POST /api/v1/agents/sign-ins/*/refuse',
      'POST /api/v1/me/agents',
    ],
  },
  'lib/api/auth.ts': {
    why: "a maker's GitHub account; settings say so when it can't be reached",
    asks: ['GET /api/v1/github/connection', 'POST /api/v1/github/connect'],
  },
  'lib/blob-url.ts': { why: 'pictures in chats and tasks', asks: ['* /blobs/sha256/*'] },
  'net/index.ts': {
    why: 'the design after somebody changed the game in the room; without it a player keeps the one that runs',
    asks: ['GET /api/v1/games/*/branches/*/design'],
  },
  'routes/activity/ActivityScreen.tsx': { why: 'tasks', asks: ['GET /api/v1/games/*/tickets/*/detail'] },
  'routes/activity/useActivityGames.ts': { why: 'tasks', asks: ['GET /api/v1/jobs'] },
  'routes/game/EditRelease.tsx': {
    why: 'an approved change on its way to players, in the editor',
    asks: ['GET /api/v1/games/*/change-release', 'POST /api/v1/games/*/review-rounds/*/promotion/retry'],
  },
  'routes/game/LoadingLayer.tsx': {
    why: 'a smaller loading picture for an old version; without it the game loads without one',
    asks: ['* /api/v1/artifacts/media/d/*/*/*', '* /api/v1/artifacts/media/d/*/*/a/*'],
  },
  'routes/game/game-preferences.ts': { why: 'settings of a game', asks: ['PATCH /api/v1/games/*'] },
  'routes/game/releases/api.ts': {
    why: 'publishing',
    asks: [
      'POST /api/v1/games/*/builds/*/input-override',
      'POST /api/v1/games/*/publish',
      'POST /api/v1/games/*/rollback',
    ],
  },
  'routes/games/GameModerationActions.tsx': {
    why: 'what administrators do with a game',
    asks: ['POST /api/v1/admin/games/*/*', 'PATCH /api/v1/games/*'],
  },
  'routes/games/GameNameField.tsx': {
    why: 'the name and logo of a game, for its maker',
    asks: ['PATCH /api/v1/games/*'],
  },
  'routes/games/useActiveJobs.ts': { why: 'running work of a maker', asks: ['GET /api/v1/jobs'] },
  'routes/games/useBranches.ts': {
    why: 'the versions of a game; without an answer there is one, the main version',
    asks: ['GET /api/v1/games/*/branches'],
  },
  'routes/games/useGames.ts': { why: 'games that a maker may fork', asks: ['GET /api/v1/forkable-games'] },
  'routes/games/useModerationDirectory.ts': { why: 'all games, for administrators', asks: ['GET /api/v1/admin/games'] },
  'routes/games/useResumeCreation.ts': {
    why: 'a game whose making stopped halfway',
    asks: ['POST /api/v1/games/*/resume'],
  },
};

/** Requests that neither server has a route for. */
export const nobodyAnswers: Readonly<Record<string, string>> = {
  'components/glass/catalogue/animation-stage.ts * /api/catalog/unavailable-resource':
    'the component gallery shows a picture that failed',
  'features/editor/api.ts GET /api/v1/games/*/branches/*/reapply':
    'a fault: the API has /reapply/:buildId, so the editor never asks what to do with changes when a new build arrives (#5277)',
  'features/editor/api.ts POST /api/v1/games/*/branches/*/reapply':
    'the same fault: the API has /reapply/:buildId/answers',
  'features/worker-builds/useTicketSend.ts POST /api/v1/core/tickets/*/conversation/uploads':
    'never sent: the bar of a task of Open Game Maker itself offers no pictures (`attachmentsEnabled`)',
  'features/worker-builds/useTicketSend.ts POST /api/v1/uploads': 'never sent: this is the address without a task',
};

/**
 * What the test can't read, as `<file>: <code>`: an address from an answer of the API or from a component, a sender given
 * to another function, and pictures and passes that are fetched without a sender. Look at a new one by hand. When
 * production has no pass to give (`asset-pass.ts`), the app goes on without one.
 */
export const unreadPaths: readonly string[] = [
  "components/asset-browser/taxonomy-thumbnails.ts: '/api/catalog/taxonomy/thumbnails/'",
  'components/asset-browser/taxonomy-thumbnails.ts: `/api/v1/games/${encodeURIComponent(gameId)}/assets/taxonomy/thumbnails/`',
  'components/asset-browser/taxonomy-thumbnails.ts: thumbnail.url',
  'components/asset-browser/taxonomy-thumbnails.ts: thumbnail.url2x',
  'features/build-chat/edit.ts: path',
  'features/build-chat/useGameConversation.ts: path(after)',
  'features/editor/UiLibraryPanel.tsx: assetApiUrl: apiUrl',
  'features/editor/frame.ts: assetApiUrl: apiUrl',
  'features/editor/palette-thumbnails.ts: `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`',
  'features/editor/palette-thumbnails.ts: `/api/v1/artifacts/media/p/${encodeURIComponent(gameId)}/${encodeURIComponent(ticket)}/${encodeURIComponent(buildId)}/`',
  'features/game-menu/useReviewDismissal.ts: current.path',
  "features/live-preview/FrameCover.tsx: '/api/v1/artifacts/media/d/$1/$2/'",
  'features/live-preview/FrameCover.tsx: assetApiUrl: apiUrl',
  'features/scope-chat/ScopeChat.tsx: request: api',
  'features/scope-chat/admit.ts: request: api',
  'features/worker-builds/BuildTracker.tsx: `/api/v1/asset-updates/${encodeURIComponent(update.asset.noticeId)}/screenshot`',
  'features/worker-builds/MissingMedia.tsx: path',
  'features/worker-builds/MissingMedia.tsx: retry: request',
  "lib/api/asset-pass.ts: '/api/v1/artifacts/asset-pass'",
  "lib/sound/music.ts: '/api/v1/artifacts/media/'",
  "routes/catalogue-detail/flag.ts: upload(request, '/me/executor/thread/uploads', input.image)",
  'routes/catalogue-detail/flag.ts: upload(request, `${path}/uploads`, input.image)',
  "routes/catalogue/api.ts: '/api/catalog'",
  "routes/catalogue/api.ts: '/api/catalog/'",
  "routes/catalogue/api.ts: '/api/catalog/style-sets/'",
  'routes/catalogue/api.ts: `/api/catalog${path}`',
  'routes/catalogue/api.ts: path',
  "routes/game/LoadingLayer.tsx: '/api/v1/artifacts/media/d/'",
  'routes/game/LoadingLayer.tsx: `${url.pathname}${url.search}`',
  "routes/game/player-saves.ts: '/api/v1'",
  'routes/new/FamilyStep.tsx: `/api/catalog/style-families/${encodeURIComponent(family.id)}/thumbnail`',
  'routes/new/catalog.ts: pack.thumbnailUrl',
  'routes/new/useNewGameFinish.ts: request: api',
  'routes/new/useNewGameFinish.ts: saveAdjustSelection(gameId, assets.adjust, inventory, api, adjustSaveState.current, adjustStyles)',
];
