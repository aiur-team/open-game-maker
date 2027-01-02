import type { EditorView } from '@ogm/contracts';
import type Phaser from 'phaser';

import { isHome } from '../view.js';

/**
 * Shows the editor's view through a Phaser camera that fills the frame, for `GameInstance.setView`. Away from home its
 * bounds and follow are off. Home puts zoom, scroll and bounds back and calls `restore`, where the game starts its follow
 * again: Phaser does not say whom a camera followed.
 */
export function createPhaserView(
  camera: Phaser.Cameras.Scene2D.Camera,
  restore: () => void,
): (view: EditorView) => void {
  let own: { zoomX: number; zoomY: number; scrollX: number; scrollY: number; useBounds: boolean } | undefined;

  return (view) => {
    if (isHome(view)) {
      if (!own) return;
      const { zoomX, zoomY, scrollX, scrollY, useBounds } = own;
      own = undefined;
      camera.setZoom(zoomX, zoomY);
      camera.setScroll(scrollX, scrollY);
      camera.useBounds = useBounds;
      restore();
      camera.setScroll(scrollX, scrollY); // A follow starts with its player in the middle.
      return;
    }
    if (!own) {
      const { zoomX, zoomY, scrollX, scrollY, useBounds } = camera;
      own = { zoomX, zoomY, scrollX, scrollY, useBounds };
      camera.stopFollow();
      camera.useBounds = false;
    }
    const { pan, zoom } = view;
    const zoomX = own.zoomX * zoom;
    const zoomY = own.zoomY * zoom;
    /* Phaser zooms around the camera's origin, the view around the middle of the frame. */
    const shiftX = pan[0] + (camera.originX - 0.5) * (zoom - 1);
    const shiftY = pan[1] + (camera.originY - 0.5) * (zoom - 1);
    camera.setZoom(zoomX, zoomY);
    camera.setScroll(own.scrollX - (shiftX * camera.width) / zoomX, own.scrollY - (shiftY * camera.height) / zoomY);
  };
}
