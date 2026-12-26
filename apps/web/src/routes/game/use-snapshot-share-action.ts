import { useMemo, useRef, useState } from 'react';

import type { GameMenuAction } from '../../app/GameMenu';
import { pushToast } from '../../lib/notify/slice';
import { shortSnapshotLink } from '../../features/share/short-link';
import { deliverSnapshotLink, snapshotName } from './play-snapshot';

export function useSnapshotShareAction({
  available,
  disabled,
  title,
  keepMoment,
}: {
  available: boolean;
  disabled: boolean;
  title?: string;
  keepMoment(name: string): Promise<string>;
}): GameMenuAction[] {
  const pending = useRef(false);
  const [sharing, setSharing] = useState(false);

  return useMemo(() => {
    if (!available) return [];
    const share = async () => {
      if (disabled || pending.current) return;
      pending.current = true;
      setSharing(true);
      try {
        await deliverSnapshotLink(await shortSnapshotLink(await keepMoment(snapshotName(title))));
      } catch {
        pushToast('Could not keep this moment');
      } finally {
        pending.current = false;
        setSharing(false);
      }
    };
    return [
      { id: 'snapshot', label: 'Share this moment', icon: 'link', disabled: disabled || sharing, onSelect: share },
    ];
  }, [available, disabled, keepMoment, sharing, title]);
}
