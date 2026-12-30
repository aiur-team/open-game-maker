import { useLayoutEffect } from 'react';

/** What every step of the Versions window gets from it. */
export type StepProps = {
  gameId: string;
  /** Shows the step's name in the window's head. */
  onTitle(title: string): void;
  /** While something is being written, Back waits. */
  onBusy(busy: boolean): void;
  /** Done: the list again, with this version's row open. */
  onDone(version?: string): void;
};

export function useStepHead({ onTitle, onBusy }: Pick<StepProps, 'onTitle' | 'onBusy'>, title: string, busy: boolean) {
  useLayoutEffect(() => onTitle(title), [onTitle, title]);
  useLayoutEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [onBusy, busy]);
}
