import { GlassResourceChip } from '../../components/glass/GlassChrome';
import { useEnergy } from './api';

/** Remaining provider limits; a missing or stale reading is shown as unknown. */
export function ResourceChip({ onToggle }: { onToggle(): void }) {
  const { data } = useEnergy();
  const remaining = (pattern: RegExp) => {
    const values = (data?.sources ?? [])
      .filter((source) => pattern.test(source.id) && !source.stale && source.usedPercent !== null)
      .map((source) => source.usedPercent!);
    return values.length ? Math.round(100 - Math.max(...values)) : null;
  };
  const minerals = remaining(/^(claude|codex):/);
  const gas = remaining(/^fal$/);
  return (
    <GlassResourceChip
      minerals={minerals}
      gas={gas}
      mineralIcon={<img src="/resources/minerals.svg" alt="" />}
      gasIcon={<img src="/resources/gas.svg" alt="" />}
      onClick={onToggle}
      aria-label={`Minerals ${minerals === null ? 'unknown' : `${minerals} percent remaining`}, Gas ${gas === null ? 'unknown' : `${gas} percent remaining`}`}
    />
  );
}
