// Routes that can read or steer agent work. Playback and report submission are deliberately outside this list.
const AGENT_ROUTES = [
  /^\/api\/v1\/(?:jobs|game-drafts)(?:\/|$)/u,
  /^\/api\/v1\/new-game\/logos(?:\/|$)/u,
  /^\/api\/v1\/energy(?:\/|$)/u,
  /^\/api\/v1\/analytics\/(?:builds|rollups)(?:\/|$)/u,
  /^\/api\/v1\/admin\/(?:settings|allowances|budget|users|members|invites)(?:\/|$)/u,
  /^\/api\/v1\/admin\/games\/import$/u,
  /^\/api\/v1\/me\/(?:executor\/thread|commands|core-commands|tasks)(?:\/|$)/u,
  /^\/api\/v1\/core\/(?:commands|tickets|inbox-dismissals)(?:\/|$)/u,
  /^\/api\/v1\/voice\/(?:token|dictation-token)$/u,
  /^\/api\/v1\/games\/[^/]+\/(?:commands|question-session|inbox-dismissals|reviews|review-drafts|review-rounds|review-play-check|workers|tickets|previews|live|build-order|build-activity)(?:\/|$)/u,
  /^\/api\/v1\/games\/[^/]+\/editor\/previews(?:\/|$)/u,
  /^\/api\/v1\/games\/live-resolve(?:\/|$)/u,
];

export function isAgentRoute(path: string, method = 'GET'): boolean {
  return (
    (method === 'POST' &&
      (path === '/api/v1/games' ||
        /^\/api\/v1\/games\/[^/]+\/(?:provision|resume)$/u.test(path) ||
        /^\/api\/v1\/games\/[^/]+\/conversation\/messages\/[^/]+\/confirm$/u.test(path))) ||
    AGENT_ROUTES.some((pattern) => pattern.test(path))
  );
}

export function isQaPreviewRead(path: string, method: string): boolean {
  return method === 'GET' && /^\/api\/v1\/games\/[^/]+\/previews(?:\/[^/]+\/design)?$/u.test(path);
}
