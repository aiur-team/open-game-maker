/** Safari's engine for a touch part: on another computer where the host names one, else on this one. */
import { webkit, type Browser } from 'playwright';
import { launchWebkit } from '../src/browser';

/** A computer that is off, or on which somebody plays, does not answer; behind a tunnel the line is cut at once. */
const CONNECT_MS = 15_000;
const SILENT = /socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|Timeout \d+ms/u;

/**
 * `OGM_INPUT_CHECK_WEBKIT` is the address of a server as in `ops/webkit-server`. The page still comes from this computer:
 * the other one reaches this one's loopback, and only for as long as the browser is connected. `where` is for the
 * result, which others can read: it never holds the address.
 */
export async function openSafari(
  // eslint-disable-next-line no-restricted-properties -- not among the arguments, as its path is a secret that `ps` would show
  address = process.env.OGM_INPUT_CHECK_WEBKIT,
): Promise<{ browser: Browser; where: string }> {
  if (!address) return { browser: await launchWebkit(), where: '' };
  try {
    const browser = await webkit.connect(address, { exposeNetwork: '<loopback>', timeout: CONNECT_MS });
    return { browser, where: "; Safari's engine on another computer" };
  } catch (error) {
    /* A wrong path or another version of Playwright stays wrong, so it must not look like a computer that is off. */
    const did = SILENT.test(String(error)) ? 'did not answer' : 'refused';
    return { browser: await launchWebkit(), where: `; Safari's engine on this computer, as the other one ${did}` };
  }
}
