import { authClient, type Session } from '../../lib/api/auth';
import { createOwnedDataStore } from './store';

export class OwnedDataSessionChangedError extends Error {
  constructor() {
    super('The signed-in session changed. Reopen Game files to continue.');
  }
}

/** Bind async file selection and storage to the session that opened the form. */
export function createOwnedDataSession(userId: string, sessionId: string) {
  const isCurrent = () => {
    const current: Session | null | undefined = authClient.$store.atoms.session?.get()?.data;
    return current?.user.id === userId && current?.session.id === sessionId;
  };
  return {
    store: createOwnedDataStore({
      currentUserId: () => (isCurrent() ? userId : undefined),
      currentSessionId: () => (isCurrent() ? sessionId : undefined),
    }),
    check() {
      if (!isCurrent()) throw new OwnedDataSessionChangedError();
    },
  };
}
