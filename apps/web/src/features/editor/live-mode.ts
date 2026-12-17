import type { GameManifest } from '@ogm/contracts/browser';
import { breadcrumb } from '../telemetry/telemetry';

type Mode = 'play' | 'edit';

/**
 * Moves a live-edit game toward the most recently requested mode, one confirmed switch at a time, so rapid
 * Play/Edit toggles never overlap on the bridge. Call with no mode to retry the pending target.
 */
export function liveModeDriver(change: (mode: Mode) => Promise<void>, available: () => boolean) {
  let mode: Mode = 'play';
  let target: Mode = 'play';
  let running: Promise<void> | undefined;
  const drive = async () => {
    while (available() && mode !== target) {
      const next = target;
      await change(next);
      mode = next;
    }
  };
  const kick = (): Promise<void> => {
    if (!running && available() && mode !== target)
      running = drive().then(
        () => {
          running = undefined;
          return kick();
        },
        (error: unknown) => {
          running = undefined;
          throw error;
        },
      );
    return running ?? Promise.resolve();
  };
  return (next?: Mode): Promise<void> => {
    if (next) target = next;
    return kick();
  };
}

/** The frame controller's live switch: only a ready game that declares `live-edit` is held; failures are logged. */
export function frameLiveMode(
  frame: () => { changeLiveMode?(mode: Mode): Promise<void> },
  readyManifest: () => GameManifest | undefined,
) {
  const drive = liveModeDriver(
    (mode) => frame().changeLiveMode!(mode),
    () => frame().changeLiveMode !== undefined && readyManifest()?.capabilities.includes('live-edit') === true,
  );
  return (mode?: Mode) =>
    drive(mode).catch((error: unknown) =>
      breadcrumb(`live mode failed: ${error instanceof Error ? error.message : String(error)}`),
    );
}
