import type { EditorView } from '@ogm/contracts';
import { PerspectiveCamera, type OrthographicCamera } from 'three';

import { isHome } from '../view.js';

/**
 * Shows the editor's view through the game's camera, for `GameInstance.setView`. Picking and projecting with the camera
 * then follow by themselves. It uses the camera's view offset: home clears it.
 */
export function viewThree(camera: PerspectiveCamera | OrthographicCamera, view: EditorView): void {
  if (isHome(view)) return camera.clearViewOffset();
  const { pan, zoom } = view;
  /* three sets a perspective camera's aspect to width / height of the whole picture. */
  const width = camera instanceof PerspectiveCamera ? camera.aspect : 1;
  const left = 0.5 - (0.5 + pan[0]) / zoom;
  const top = 0.5 - (0.5 + pan[1]) / zoom;
  camera.setViewOffset(width, 1, left * width, top, width / zoom, 1 / zoom);
}
