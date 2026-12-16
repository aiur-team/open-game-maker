import type { HostBridge } from './bridge.js';

/** Retain a ready async-save frame until its final save is posted, with the bridge's bounded timeout. */
export function frameCloser(bridge: HostBridge, wrapper: HTMLElement): () => void {
  let asyncSaves = false;
  bridge.on('ready', ({ manifest }) => {
    asyncSaves = manifest.asyncSaves === true;
  });
  return () => {
    const finish = () => {
      bridge.close();
      wrapper.remove();
    };
    if (!asyncSaves) return finish();
    wrapper.hidden = true;
    void bridge
      .suspend({ closing: true })
      .catch(() => undefined)
      .finally(finish);
  };
}
