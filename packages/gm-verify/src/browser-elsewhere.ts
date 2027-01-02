import { webkit, type Browser } from 'playwright';

/** A computer that is off, or on which somebody plays, does not answer; behind a tunnel the line is cut at once. */
export const ELSEWHERE_CONNECT_MS = 15_000;
const SILENT = /socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|Timeout \d+ms/u;
const PAUSE_MS = 5_000;

/** A wrong path or another version of Playwright stays wrong, so it must not look like a computer that is off. */
export const elsewhereDid = (error: unknown): 'did not answer' | 'refused' =>
  SILENT.test(String(error)) ? 'did not answer' : 'refused';

/** The browser on the other computer could not be used. Its message never holds the address, whose path is a secret. */
export class BrowserElsewhereError extends Error {}

/**
 * Safari's engine on another computer, from a server as in `ops/webkit-server`, for a check that this computer is too
 * slow to judge. It waits up to `waitMs` for a computer that is off or busy, and then gives up: there is no second choice.
 * The pages of `hosts` still come through this computer.
 */
export async function connectWebkit(address: string, hosts: string[], waitMs = 120_000): Promise<Browser> {
  const exposeNetwork = ['<loopback>', ...hosts].join(',');
  for (const end = Date.now() + waitMs; ;) {
    try {
      return await webkit.connect(address, { exposeNetwork, timeout: ELSEWHERE_CONNECT_MS });
    } catch (error) {
      const did = elsewhereDid(error);
      if (did === 'refused' || Date.now() + PAUSE_MS > end)
        throw new BrowserElsewhereError(`the browser on the other computer ${did}`);
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}
