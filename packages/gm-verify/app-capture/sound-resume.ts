/** `gm qa sound-resume`: stops the app's sound during play and listens whether a tap in the game brings it back. */
import type { Page } from 'playwright';
import { judgeSoundResume, RESUME_MS, SILENCE, type Interruption } from '../src/qa/shell-checks';
import { runCheck, setHidden } from './shell-play';

/** A game may need a moment, or some play, before its first sound. */
const FIRST_SOUND_MS = 10_000;

type Listener = { context?: BaseAudioContext; analyser?: AnalyserNode };
type ListeningWindow = Window & { __qaSound?: Listener };

/** Listens at the app's audio output. As on an iPhone, the app plays the game's sound through its own context. */
function listenToApp() {
  if (window.top !== window) return;
  localStorage.setItem('ogm.hostAudio', '1');
  const listener: Listener = {};
  (window as ListeningWindow).__qaSound = listener;
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => AudioNode;
  AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
    if (to[0] instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      if (listener.context !== this.context) {
        listener.context = this.context;
        listener.analyser = this.context.createAnalyser();
      }
      connect.call(this, listener.analyser);
    }
    return connect.apply(this, to);
  } as typeof AudioNode.prototype.connect;
}

/** The loudest sample of the last moment, and the context's clock, which stands still while it is stopped. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const { context, analyser } = (window as ListeningWindow).__qaSound ?? {};
    if (!context || !analyser) return { clock: 0, peak: 0 };
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return { clock: context.currentTime, peak: samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0) };
  });

const stopSound = (page: Page) =>
  page.evaluate(() => ((window as ListeningWindow).__qaSound!.context as AudioContext).suspend());

/** Taps the game and waits for new sound; null when none came in time. */
async function tapAndListen(page: Page): Promise<number | null> {
  const stopped = (await listen(page)).clock;
  const started = Date.now();
  /* Forced: a game with a floating stick has the app's touch zone over it, which takes a finger's tap as the game's. */
  await page.locator('.game-frame iframe').tap({ force: true });
  while (Date.now() - started <= RESUME_MS) {
    const { clock, peak } = await listen(page);
    /* A stopped analyser repeats its last sound, so only what came after 0.1 s of a running clock counts. */
    if (clock > stopped + 0.1 && peak > SILENCE) return Date.now() - started;
    await page.waitForTimeout(50);
  }
  return null;
}

await runCheck(async (open) => {
  const { page, play } = await open({ initScript: listenToApp });
  let heard = 0;
  for (const until = Date.now() + FIRST_SOUND_MS; heard <= SILENCE && Date.now() < until;) {
    await play(1);
    heard = (await listen(page)).peak;
  }
  if (heard <= SILENCE) return judgeSoundResume(heard, []);

  const interruptions: Interruption[] = [];
  await stopSound(page);
  interruptions.push({ name: 'a call over the open page', backAfterMs: await tapAndListen(page) });

  await stopSound(page);
  await setHidden(page, true);
  await page.waitForTimeout(500);
  await setHidden(page, false);
  /* The app pauses a game that went to the background; the player goes on from its menu. */
  if (await page.locator('.platform-pause-dialog:is([aria-label="Paused"], [aria-label="Game menu"])').isVisible())
    await page.keyboard.press('Escape');
  interruptions.push({ name: 'a trip to another app', backAfterMs: await tapAndListen(page) });
  return judgeSoundResume(heard, interruptions);
});
