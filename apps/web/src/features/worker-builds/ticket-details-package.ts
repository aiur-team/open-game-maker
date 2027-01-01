import type { DetailReader, DetailState, TicketDetailController } from '@aiur/ticket-details/controller';
import { useEffect, useState } from 'react';

export type StartController = (
  reader: DetailReader,
  changed: (state: DetailState) => void,
) => Pick<TicketDetailController, 'state' | 'open' | 'reconnect' | 'close' | 'loadEarlier'>;

/** Aiur's controller is loaded only where the switch is on. */
export const loadTicketDetails = async (): Promise<StartController> => {
  const { TicketDetailController } = await import('@aiur/ticket-details/controller');
  return (reader, changed) => new TicketDetailController(reader, changed);
};

/** The package once it is loaded; `failed` when it does not load, which leaves today's view. */
export function useTicketDetails(wanted: boolean, load: () => Promise<StartController>) {
  const [loaded, setLoaded] = useState<{ start?: StartController; failed: boolean }>({ failed: false });
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    load().then(
      (start) => current && setLoaded({ start, failed: false }),
      () => current && setLoaded({ failed: true }),
    );
    return () => {
      current = false;
    };
  }, [wanted, load]);
  return loaded;
}
