/** Safari's engine for a touch part: on another computer where the host names one, else on this one. */
import { webkit, type Browser } from 'playwright';
import { launchWebkit } from '../src/browser';

/** A computer that is off, or on which somebody plays, does not answer at all. */
const CONNECT_MS = 15_000;

/**
 * `OGM_INPUT_CHECK_WEBKIT` is the address of a server as in `ops/webkit-server`. The page still comes from this computer:
 * the other one reaches this one's loopback, and only for as long as the browser is connected. `where` is for the result.
 */
export async function openSafari(
  // eslint-disable-next-line no-restricted-properties -- not among the arguments, as its path is a secret that `ps` would show
  address = process.env.OGM_INPUT_CHECK_WEBKIT,
): Promise<{ browser: Browser; where: string }> {
  if (!address) return { browser: await launchWebkit(), where: '' };
  const host = URL.canParse(address) ? new URL(address).hostname : 'the other computer';
  try {
    const browser = await webkit.connect(address, { exposeNetwork: '<loopback>', timeout: CONNECT_MS });
    return { browser, where: `; Safari's engine on ${host}` };
  } catch {
    /* Its message holds the whole address. */
    return { browser: await launchWebkit(), where: `; Safari's engine on this computer, as ${host} did not answer` };
  }
}
