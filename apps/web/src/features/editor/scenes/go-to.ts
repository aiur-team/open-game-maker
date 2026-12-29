import { useSearchParams } from 'react-router';

/** Starts the game over in one of its scenes or scenarios, or with neither in the person's own game. */
export function useGoTo() {
  const [, setParams] = useSearchParams();
  return (to: { scene?: string; scenario?: string }) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const name of ['scene', 'scenario', 'rev']) next.delete(name);
        for (const [name, value] of Object.entries(to)) next.set(name, value);
        return next;
      },
      { replace: true },
    );
}
