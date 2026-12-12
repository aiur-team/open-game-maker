import { encodeSaveQrEnvelope, encodeSaveQrFrames, encodeSaveQrStatic, renderSaveQr } from '@gm/device-sync/save-qr';
import type { SaveRecord } from '@ogm/contracts/scores';

import type { SaveQrView } from './render.js';

export const saveSlots = [
  ['auto', 'Autosave'],
  ['1', 'Slot 1'],
  ['2', 'Slot 2'],
  ['3', 'Slot 3'],
] as const satisfies readonly (readonly [SaveRecord['slot'], string])[];
const frameDwellMs = 250;

type StaticExport = { kind: 'static'; qr: SaveQrView };
type ScannerExport = { kind: 'scanner'; qr: SaveQrView; frames: string[] };
type FrameExport = { kind: 'loop'; qr: SaveQrView; frames: string[]; index: number; nextAt: number };
type UnavailableExport = { kind: 'unavailable'; message: string };
export type SaveExport = StaticExport | ScannerExport | FrameExport | UnavailableExport;

const unavailable: UnavailableExport = { kind: 'unavailable', message: 'QR export is unavailable.' };

export function prepareSaveExport(record: SaveRecord, claimUrl: string | null): SaveExport {
  const envelope = encodeSaveQrEnvelope(record);
  if (!envelope) return { kind: 'unavailable', message: 'Save is too large for QR.' };
  if (!claimUrl) return unavailable;

  const staticLink = encodeSaveQrStatic(envelope, `${claimUrl}#`);
  const modules = renderSaveQr(staticLink ?? claimUrl);
  if (!modules) return unavailable;
  if (staticLink) return { kind: 'static', qr: { modules, message: 'Scan with your phone' } };

  const frames = encodeSaveQrFrames(envelope);
  return frames ? { kind: 'scanner', frames, qr: { modules, message: 'Open scanner on phone' } } : unavailable;
}

export function showSaveFrame(frames: string[], index: number, now: number): SaveExport {
  const modules = renderSaveQr(frames[index]!);
  if (!modules) return unavailable;
  return {
    kind: 'loop',
    frames,
    index,
    nextAt: now + frameDwellMs,
    qr: { modules, message: `Frame ${index + 1} / ${frames.length}` },
  };
}
