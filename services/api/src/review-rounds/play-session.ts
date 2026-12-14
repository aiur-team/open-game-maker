import { authContextFor } from '../auth/routes.js';
import { parseEmailList } from '../auth/access.js';
import { qaAccountEmail } from '../auth/qa-accounts.js';
import type { AppDeps } from '../app/types.js';
import { ensureFixedQaAccount, mintQaSession } from '../qa/fixed-accounts.js';

/**
 * The browser behind a Play check is automation, so it never signs in as the person who asked (#3000): it opens the
 * build on the tailnet preview, which costs no Netlify traffic, as the QA admin, the one QA account that may open any
 * creator's review builds. The session carries agent proof, because the editor's review routes require it, and is kept
 * in memory only.
 */
export function previewPlaySession(deps: AppDeps, preview: string, now: () => number = Date.now) {
  let held: { cookie: string; expiresAt: number } | undefined;
  return async (target: string): Promise<{ url: string; cookie: string }> => {
    if (!held || held.expiresAt - now() < 60 * 60_000) {
      const context = authContextFor(deps);
      if (!context) throw new Error('auth is unavailable');
      const { userId } = ensureFixedQaAccount(deps.db, {
        email: qaAccountEmail('admin', deps.config.appOrigin),
        role: 'admin',
        appOrigin: deps.config.appOrigin,
        maintainers: parseEmailList(context.env.OGM_MAINTAINER_EMAILS),
        log: deps.log,
      });
      const session = await mintQaSession(deps.db, context.auth, userId, deps.log, { agentProof: true });
      held = { cookie: `${session.cookie.name}=${session.cookie.value}`, expiresAt: Date.parse(session.expiresAt) };
    }
    const from = new URL(target);
    const url = new URL(preview);
    url.pathname = from.pathname;
    url.search = from.search;
    return { url: url.href, cookie: held.cookie };
  };
}
