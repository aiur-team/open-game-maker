import { useEffect, useEffectEvent, useRef } from 'react';

import { startQrCamera, type CameraFailure, type CameraFrame } from './camera';

export function useQrCamera(active: boolean, onFrame: CameraFrame, onFailure: (reason: CameraFailure) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const handleFrame = useEffectEvent(onFrame);
  const handleFailure = useEffectEvent(onFailure);

  useEffect(() => {
    if (active && video.current) {
      return startQrCamera(
        video.current,
        (value, signal) => handleFrame(value, signal),
        (reason) => handleFailure(reason),
      );
    }
  }, [active]);

  return video;
}
