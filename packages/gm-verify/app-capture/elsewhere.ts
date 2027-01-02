/** The browser a part is played in: on another computer where the host names one, else on this one. */
import { chromium, webkit, type Browser } from 'playwright';

import { ELSEWHERE_CONNECT_MS, elsewhereDid } from '../src/browser-elsewhere';

const ENGINES = {
  webkit: { engine: webkit, name: "Safari's engine" },
  chromium: { engine: chromium, name: 'Chromium' },
};

/**
 * `OGM_INPUT_CHECK_WEBKIT` is the address of a server as in `ops/webkit-server`. The page still comes from this computer:
 * the other one reaches this one's loopback, and only for as long as the browser is connected. `where` opens the
 * result, whose end may be cut off. Others can read it, so it never holds the address.
 */
export async function openBrowser(
  browser: keyof typeof ENGINES,
  /** Starts this computer's own. */
  own: () => Promise<Browser>,
  // eslint-disable-next-line no-restricted-properties -- not among the arguments, as its path is a secret that `ps` would show
  address = process.env.OGM_INPUT_CHECK_WEBKIT,
): Promise<{ browser: Browser; where: string }> {
  if (!address) return { browser: await own(), where: '' };
  const { engine, name } = ENGINES[browser];
  try {
    const remote = await engine.connect(address, { exposeNetwork: '<loopback>', timeout: ELSEWHERE_CONNECT_MS });
    return { browser: remote, where: `${name} on another computer; ` };
  } catch (error) {
    return { browser: await own(), where: `${name} on this computer, as the other one ${elsewhereDid(error)}; ` };
  }
}
