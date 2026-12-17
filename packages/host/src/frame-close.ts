import type { HostBridge } from './bridge.js';

/** Retain a ready async-save frame until its final save is posted, with the bridge's bounded timeout. */
export function frameCloser(bridge: HostBridge, wrapper: HTMLElement) {
  let asyncSaves = false;
  return {
    ready(value: boolean) {
      asyncSaves = value;
    },
    close() {
      const finish = () => {
        bridge.close();
        wrapper.remove();
      };
      if (!asyncSaves) return finish();
      wrapper.hidden = true;
      wrapper.querySelector('iframe')?.setAttribute('title', 'Closing game');
      void bridge
        .suspend({ closing: true })
        .catch(() => undefined)
        .finally(finish);
    },
  };
}
