import type { StoredCommand } from '../build-chat/store.js';

// Where no Aiur link answers a job's questions (Aiur off, or a job with no daemon), the app keeps the question itself
// (#4919): it gets its own decision id when stored, is listed like any other, and its answer goes straight to the
// asking agent's inbox. A question Aiur owns keeps an empty decision id until Aiur's poller fills it in; never both.
const PREFIX = 'app_';

export const appDecisionId = (commandId: string) => `${PREFIX}${commandId}`;

export const isAppDecision = (decisionId: string) => decisionId.startsWith(PREFIX);

export const isAppOwned = (command: Pick<StoredCommand, 'decision_id'>) => isAppDecision(command.decision_id);
