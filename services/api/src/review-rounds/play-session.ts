import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { authContextFor } from '../auth/routes.js';
import { parseEmailList } from '../auth/access.js';
import { qaAccountEmail } from '../auth/qa-accounts.js';
import type { AppDeps } from '../app/types.js';
import { ensureFixedQaAccount, mintQaSession } from '../qa/fixed-accounts.js';

/**
 * The browser behind a Play check is automation, so it never signs in as the person who asked (#3000): it opens the
 * build on the tailnet preview, which costs no Netlify traffic, as the QA admin, the one QA account that may open any
 * creator's review builds. Each check gets its own session, with agent proof because the editor's review routes
 * require it, and `end` deletes it, so no cookie outlives its check.
 */
export async function previewPlaySession(deps: AppDeps, preview: string, target: string) {
  const context = authContextFor(deps);
  if (!context) throw new Error('auth is unavailable');
  const { userId } = ensureFixedQaAccount(deps.db, {
    email: qaAccountEmail('admin', deps.config.appOrigin),
    role: 'admin',
    appOrigin: deps.config.appOrigin,
    maintainers: parseEmailList(context.env.OGM_MAINTAINER_EMAILS),
    log: deps.log,
  });
  const { cookie } = await mintQaSession(deps.db, context.auth, userId, deps.log, { agentProof: true });
  const token = decodeURIComponent(cookie.value).split('.')[0]!;
  const from = new URL(target);
  const url = new URL(preview);
  url.pathname = from.pathname;
  url.search = from.search;
  return {
    url: url.href,
    cookie: `${cookie.name}=${cookie.value}`,
    end: () => void deps.db.delete(schema.session).where(eq(schema.session.token, token)).run(),
  };
}

export async function checkPreviewPlay(
  deps: AppDeps,
  preview: string,
  target: string,
  slotOptions?: { waitMs: number; signal: AbortSignal },
) {
  const verify = await import('@ogm/gm-verify');
  const slot = await verify.acquireSlot(slotOptions);
  try {
    const opened = await previewPlaySession(deps, preview, target).catch((error: Error) => {
      deps.log({ event: 'review-play-check-setup-failed', level: 'warn', reason: error.message });
      throw error;
    });
    try {
      return await verify.checkReviewPlay(opened.url, undefined, opened.cookie);
    } finally {
      opened.end();
    }
  } finally {
    slot.release();
  }
}
