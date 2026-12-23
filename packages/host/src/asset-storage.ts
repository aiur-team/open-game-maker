/**
 * The browser's Cache Storage for callers that can do without it. Safari sometimes never answers a call, and a game that
 * waited for the answer never started. A storage that answers nothing for two seconds is not asked again on this visit:
 * the game downloads its files, and what the device keeps stays there for the next visit.
 */
export const SILENCE_MS = 2_000;
/** For one call alone: a big file on an old phone, or an answer that got lost while the others arrive. */
const LONGEST_MS = 10_000;
const STEP_MS = 250;

let answers = 0;
let silent = false;

/** Fails once the storage is silent. An answer that comes later reaches nobody. */
async function ask<T>(request: () => Promise<T>, silence = SILENCE_MS): Promise<T> {
  let waiting = !silent;
  const giveUp = async (): Promise<never> => {
    let seen = answers;
    let quiet = 0;
    // Short steps: a busy page holds back its timers and the answers alike, and must not look like a silent storage.
    for (let waited = 0; waiting && !silent && waited < LONGEST_MS; waited += STEP_MS) {
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
      quiet = answers === seen ? quiet + STEP_MS : 0;
      seen = answers;
      if (waiting && quiet >= silence) silent = true;
    }
    throw new Error('no answer from the storage');
  };
  if (!waiting) return giveUp();
  const call = request();
  const answered = () => {
    waiting = false;
    answers += 1;
  };
  call.then(answered, answered);
  return Promise.race([call, giveUp()]);
}

/** The named store, or null where the browser has none or its storage is silent. */
export async function openStorage(name: string) {
  if (typeof caches === 'undefined' || silent) return null;
  const cache = await ask(() => caches.open(name));
  return {
    async match(key: string) {
      const hit = await ask(() => cache.match(key));
      if (!hit) return undefined;
      return {
        headers: hit.headers,
        // The small files every start waits for ask with SILENCE_MS: ten seconds of nothing look like a broken game.
        arrayBuffer: (silence = LONGEST_MS) => ask(() => hit.arrayBuffer(), silence),
      };
    },
    put: (key: string, response: Response) => ask(() => cache.put(key, response)),
    delete: (key: string) => ask(() => cache.delete(key)),
  };
}
