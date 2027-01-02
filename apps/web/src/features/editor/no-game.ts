import type { GameManifest } from '@ogm/contracts/browser';

import { NO_BUILD_ID } from './api';
import { createEditorSession } from './session';

const MANIFEST = {
  capabilities: [],
  controls: [],
  editorCategories: [],
  presentation: { orientation: 'any', minLogical: { w: 1, h: 1 }, fit: 'responsive' },
} as unknown as GameManifest;

const neverAsked = () => Promise.reject(new Error('No game is open'));

/** What the editor edits while it waits for the game: a game that declares nothing, which cannot be changed. */
export function noGame() {
  const sessionStore = createEditorSession({
    sessionId: '',
    leaseToken: 0,
    snapshot: { rev: 0, buildId: NO_BUILD_ID, doc: { schemaVersion: 1, globals: {}, entities: {} } },
    api: { postTransaction: neverAsked, getSnapshot: neverAsked },
  });
  sessionStore.setState({ readOnly: true });
  return { manifest: MANIFEST, sessionStore, session: sessionStore.getState() };
}
