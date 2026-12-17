import type { GameFrameController } from '../../features/editor/frame';
import type { SaveWrite } from '../../features/editor/hud/saves';
import type { PlatformSaveApi } from './usePlatformSaves';

/** Serialize each frame's saves with explicit checkpoints when the save backend supports it. */
export function frameSaveWrite(api: PlatformSaveApi, frame: GameFrameController, generation?: number): SaveWrite {
  return api.writeForFrame ? (...args) => api.writeForFrame!(frame, generation, ...args) : api.write;
}
