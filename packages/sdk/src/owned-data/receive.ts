import { OWNED_DATA_REQUEST, OWNED_DATA_RESULT, type OwnedDataFile } from '@ogm/contracts/owned-data';

import { validOwnedDataFiles } from './validation.js';

/** Call synchronously from the pinned classic adapter bundle before handing the Blobs to its engine worker. */
export async function receiveOwnedData(
  maxBytes: number,
): Promise<{ files: OwnedDataFile[]; hostOrigin: string; assetBase: string; assetPort?: MessagePort }> {
  const unavailable = () => new Error('Player-owned game data is unavailable.');
  const frameWindow = window;
  const script = document.currentScript;
  if (!(script instanceof HTMLScriptElement) || frameWindow.parent === frameWindow) throw unavailable();
  const {
    ogmOwnedDataChallenge: challenge,
    ogmOwnedDataParent: hostOrigin,
    ogmOwnedDataBase: assetBase,
  } = script.dataset;
  if (!challenge || !hostOrigin || !assetBase) throw unavailable();
  const adapter = script as HTMLScriptElement & { ogmOwnedDataAssetPort?: MessagePort };
  const assetPort = adapter.ogmOwnedDataAssetPort;
  delete adapter.ogmOwnedDataAssetPort;
  if (assetPort !== undefined && !(assetPort instanceof MessagePort)) throw unavailable();
  delete script.dataset.ogmOwnedDataChallenge;

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const stop = () => {
      clearTimeout(timer);
      frameWindow.removeEventListener('pagehide', pagehide);
      channel.port1.close();
    };
    const fail = () => {
      stop();
      assetPort?.close();
      reject(unavailable());
    };
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted) fail();
    };
    const timer = setTimeout(fail, 30_000);
    frameWindow.addEventListener('pagehide', pagehide);
    channel.port1.onmessageerror = fail;
    channel.port1.onmessage = (event: MessageEvent) => {
      const { data } = event;
      if (data?.type !== OWNED_DATA_RESULT || !validOwnedDataFiles(data.files, maxBytes)) return fail();
      stop();
      resolve({ files: data.files, hostOrigin, assetBase, ...(assetPort ? { assetPort } : {}) });
    };
    try {
      frameWindow.parent.postMessage({ type: OWNED_DATA_REQUEST, challenge }, hostOrigin, [channel.port2]);
    } catch {
      channel.port2.close();
      fail();
    }
  });
}
