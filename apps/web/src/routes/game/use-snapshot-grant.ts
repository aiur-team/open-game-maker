import { useEffect, useRef, useState } from 'react';
import type { SaveData } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';

type Continuation = { key: string; save: SaveData<unknown>; restoredGeneration?: number };

/** Renew a snapshot frame's URL without replacing its isolated play state with the original snapshot. */
export function useSnapshotGrant(options: {
  grantKey: string;
  snapshotKey: string;
  grant?: string;
  preserve: boolean;
  frame?: GameFrameController;
  frameRef: { current: GameFrameController | undefined };
  ready: boolean;
  resumeAfterCapture(): boolean;
}) {
  const { grantKey, snapshotKey, grant, preserve, frame, frameRef, ready } = options;
  const mounted = useRef<{ key: string; token?: string }>({ key: grantKey });
  const continuation = useRef<Continuation | undefined>(undefined);
  const continuationKey = useRef(snapshotKey);
  const renewalEpoch = useRef(0);
  const resumeAfterCapture = useRef(options.resumeAfterCapture);
  resumeAfterCapture.current = options.resumeAfterCapture;
  const [, refresh] = useState(0);

  if (mounted.current.key !== grantKey) {
    mounted.current = { key: grantKey };
  }
  if (continuationKey.current !== snapshotKey || !preserve) {
    continuationKey.current = snapshotKey;
    continuation.current = undefined;
    renewalEpoch.current += 1;
  }
  if (grant && (!preserve || !mounted.current.token || !frameRef.current)) mounted.current.token = grant;

  useEffect(() => {
    if (!preserve || !grant || grant === mounted.current.token || !frame || !ready || frameRef.current !== frame)
      return;

    let cancelled = false;
    let releasePause: ((resume: boolean) => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      releasePause?.(frameRef.current === frame && resumeAfterCapture.current());
      releasePause = undefined;
    };
    const attempt = async () => {
      if (cancelled || frameRef.current !== frame || mounted.current.key !== grantKey) return;
      const epoch = renewalEpoch.current;
      const valid = () =>
        !cancelled && frameRef.current === frame && mounted.current.key === grantKey && renewalEpoch.current === epoch;
      if (!frame.captureSave) {
        timer = setTimeout(() => void attempt(), 10_000);
        return;
      }
      try {
        // Probe first: a game can refuse saves during combat, and pausing discards pending input.
        await frame.captureSave();
        if (!valid()) return;
        if (frame.holdPause) releasePause = frame.holdPause();
        else {
          frame.pause();
          releasePause = (resume) => {
            if (resume) frame.resume();
          };
        }
        const save = await frame.captureSave();
        if (!valid()) {
          release();
          return;
        }
        continuation.current = { key: snapshotKey, save };
        mounted.current.token = grant;
        // Keep the old frame paused until the renewed one takes over.
        releasePause = undefined;
        refresh((version) => version + 1);
      } catch {
        release();
        if (valid()) timer = setTimeout(() => void attempt(), 10_000);
      }
    };
    void attempt();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      release();
    };
  }, [frame, frameRef, grant, grantKey, preserve, ready, snapshotKey]);

  return {
    token: mounted.current.token,
    continuation,
    discard: () => {
      renewalEpoch.current += 1;
      continuation.current = undefined;
    },
  };
}
