import { ConfigError } from '@ogm/config';

import { loadRoleEnv } from '../app/role-env.js';
import type { AppDeps } from '../app/types.js';
import { isStopped } from '../costs/stops.js';
import { gameFacts } from './facts.js';
import { createExecutorConversation } from '../executor-thread/answer.js';
import { createHeadlessDraftConversation } from '../new-game/draft-conversation.js';
import { ownClaude } from './claude-copy.js';
import { conversationCodexHome } from './codex-home.js';
import { createHeadlessConversation } from './headless.js';
import { chargeTurn } from './store.js';
import { loginIdentity, parseBackends, transportFor, type Backend } from './transports.js';

// Read only where the conversation routes mount (the studio role); the prod API never calls `setup`.
export const conversationEnvSpec = {
  OGM_GAME_CONVERSATION: { kind: 'string', required: false },
  OGM_GAME_CONVERSATION_BACKENDS: { kind: 'string', default: 'claude,codex' },
  OGM_GAME_CONVERSATION_DAILY_TURNS: { kind: 'int', default: '200' },
  OGM_GAME_CONVERSATION_CHANGES: { kind: 'string', default: 'off' },
} as const;

/** Turns the game chats, the Executor thread and the New Game talk step on from the environment, through the headless CLIs. */
export function configureGameConversation(deps: AppDeps, source?: Record<string, string | undefined>): void {
  const env = loadRoleEnv(conversationEnvSpec, source);
  const mode = env.OGM_GAME_CONVERSATION ?? 'off';
  if (mode !== 'on' && mode !== 'off')
    throw new ConfigError('api', [], [{ name: 'OGM_GAME_CONVERSATION', reason: 'must be on or off' }]);
  if (mode === 'off') return;
  if (!(env.OGM_GAME_CONVERSATION_DAILY_TURNS > 0))
    throw new ConfigError('api', [], [{ name: 'OGM_GAME_CONVERSATION_DAILY_TURNS', reason: 'must be positive' }]);
  const changes = env.OGM_GAME_CONVERSATION_CHANGES;
  if (changes !== 'on' && changes !== 'off')
    throw new ConfigError('api', [], [{ name: 'OGM_GAME_CONVERSATION_CHANGES', reason: 'must be on or off' }]);
  let backends: Backend[];
  try {
    backends = parseBackends(env.OGM_GAME_CONVERSATION_BACKENDS);
  } catch {
    backends = [];
  }
  if (!backends.length)
    throw new ConfigError('api', [], [{ name: 'OGM_GAME_CONVERSATION_BACKENDS', reason: 'claude or codex entries' }]);
  // A Codex entry without a home gets the chats' own small one, never the host's shared ~/.codex (#3500).
  backends = backends.map((backend) =>
    backend.kind === 'codex' && !backend.home ? { ...backend, home: conversationCodexHome() } : backend,
  );
  deps.config.gameConversationEnabled = true;
  deps.config.gameConversationDailyTurns = env.OGM_GAME_CONVERSATION_DAILY_TURNS;
  deps.config.gameConversationChanges = changes === 'on';
  const claude = ownClaude({ log: deps.log });
  // The first message should not wait for the copy. A test, which gives its own environment, makes none.
  if (!source && backends.some(({ kind }) => kind === 'claude')) void claude();
  const transports = backends.map((backend) => transportFor(backend, claude));
  const stopped = () => isStopped(deps.db, 'agents');
  const identity = backends.flatMap(loginIdentity);
  deps.gameConversation = createHeadlessConversation({
    transports,
    facts: (gameId) => gameFacts(deps, gameId),
    charge: (turnId, microUsd) => chargeTurn(deps.db, turnId, microUsd),
    log: deps.log,
    stopped,
    identity,
  });
  // The owner's Executor thread answers on the same backends while aiur is off (#3431).
  deps.executorConversation = createExecutorConversation({ transports, log: deps.log, stopped, identity });
  deps.draftConversation = createHeadlessDraftConversation({ transports, log: deps.log, stopped, identity });
}
