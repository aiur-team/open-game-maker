import { useEffect, useRef, useState } from 'react';
import type { ExportResponse, HandheldFirmware } from '@ogm/contracts/handheld';

import { postDeviceImport } from '../../lib/api/devices';
import { ExportError, fetchExportFile } from './api';
import { readCardImport, type CardFile } from './card-files';
import { checkCardAbort, hasCardFolder, pickCard, sniffFirmware, writeCard } from './SdWriter';

type ScoreImport = { scores: number; message?: string } | { scores?: never; message: string };
const importFailure = 'Could not import scores. Try Import from SD card in Settings → Devices.';
type Confirmation = { step: 'confirm'; root: FileSystemDirectoryHandle; firmware?: HandheldFirmware };
export type SdCardStage =
  | { step: 'idle' | 'picking' | 'cancelling' }
  | { step: 'writing'; progress?: number }
  | Confirmation
  | { step: 'written'; written: number; updated: boolean; imported?: ScoreImport; pruneFailed: boolean }
  | { step: 'error'; message: string };

async function importScores(files: CardFile[], signal: AbortSignal): Promise<ScoreImport> {
  const { body } = await readCardImport(files);
  checkCardAbort(signal);
  const result = await postDeviceImport(body, false, signal);
  if (!('summary' in result)) return { message: 'Link this card in Settings → Devices to import its scores.' };

  const scores = result.summary.newScores + result.summary.flagged;
  if (result.results.some(({ status }) => status === 'rejected')) {
    return { scores: scores || undefined, message: 'Some scores or saves could not be imported.' };
  }
  return { scores };
}

export function useSdCardExport(
  refresh: (firmware: HandheldFirmware, signal: AbortSignal) => Promise<ExportResponse | undefined>,
  refreshFailure: (error: unknown) => string,
) {
  const [stage, setStage] = useState<SdCardStage>({ step: 'idle' });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function start(result: ExportResponse, confirmation?: Confirmation) {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    const { signal } = request;
    let picking = !confirmation;
    let refreshing = false;
    try {
      if (picking) setStage({ step: 'picking' });
      // The native picker must run in the original click's user activation.
      const root = confirmation ? confirmation.root : await pickCard();
      picking = false;
      checkCardAbort(signal);

      if (!confirmation) {
        const firmware = await sniffFirmware(root);
        if ((firmware && firmware !== result.firmware) || (!firmware && !(await hasCardFolder(root)))) {
          checkCardAbort(signal);
          setStage({ step: 'confirm', root, firmware });
          return;
        }
      }
      checkCardAbort(signal);
      setStage({ step: 'writing' });
      const firmware = confirmation?.firmware ?? result.firmware;
      refreshing = firmware !== result.firmware || Date.parse(result.expiresAt) <= Date.now();
      const current = refreshing ? await refresh(firmware, signal) : result;
      refreshing = false;
      if (signal.aborted) return;
      if (!current) {
        setStage({ step: 'idle' });
        return;
      }
      const outcome = await writeCard(root, current, {
        fetchFile: (path) => fetchExportFile(current, path, signal),
        importDeviceFolder: (files) => importScores(files, signal),
        onProgress: (fraction) => {
          if (!signal.aborted) setStage({ step: 'writing', progress: 100 * fraction });
        },
        signal,
      });
      if (!signal.aborted) {
        setStage({
          step: 'written',
          ...outcome,
          imported: outcome.importFailed ? { message: importFailure } : outcome.imported,
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (picking && error instanceof DOMException) {
        if (error.name === 'AbortError') {
          setStage({ step: 'idle' });
          return;
        }
        if (error.name === 'SecurityError') {
          setStage({ step: 'error', message: 'Use a mouse, touch, or keyboard to choose the card.' });
          return;
        }
      }
      const message = refreshing
        ? refreshFailure(error)
        : error instanceof ExportError && error.status === 401
          ? 'Sign in to update the card.'
          : 'Could not finish updating the card. Check that it is connected and try again.';
      setStage({ step: 'error', message });
    } finally {
      pending.current = null;
      if (signal.aborted) setStage((current) => (current.step === 'cancelling' ? { step: 'idle' } : current));
    }
  }

  function reset() {
    const request = pending.current;
    request?.abort();
    setStage({ step: request ? 'cancelling' : 'idle' });
  }

  return { stage, start, reset };
}
