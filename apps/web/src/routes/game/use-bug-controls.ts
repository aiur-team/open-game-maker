import { useMemo, useRef } from 'react';

import type { GameMenuControls } from '../../app/GameMenu';

type BugControls = NonNullable<GameMenuControls['bug']>;

/**
 * The game menu's Report a bug controls. The pause menu and the pre-boot app menu open the same sheet from them
 * (#3038), so both show the game, its version, the error count and the privacy chip.
 */
export function useBugControls(input: Omit<BugControls, 'errorCount'> & { errorCount(): number }): BugControls {
  // The error count is read when the sheet opens; a fresh getter each render must not rebuild the menu controls.
  const errorCount = useRef(input.errorCount);
  errorCount.current = input.errorCount;
  const { file, readLog, captureStills, captureReplay, unsent, gameTitle, version, privateIssue, dictationOwner } =
    input;
  return useMemo(
    () => ({
      file,
      readLog,
      captureStills,
      captureReplay,
      unsent,
      gameTitle,
      version,
      privateIssue,
      dictationOwner,
      errorCount: () => errorCount.current(),
    }),
    [file, readLog, captureStills, captureReplay, unsent, gameTitle, version, privateIssue, dictationOwner],
  );
}
