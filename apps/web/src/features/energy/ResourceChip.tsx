import { GlassResourceChip } from '../../components/glass/GlassChrome';
import { useEnergy } from './api';
import { combinedReading } from './resource-readings';

/** Remaining provider limits; a missing or stale reading is shown as unknown. */
export function ResourceChip({ onToggle }: { onToggle(): void }) {
  const { data } = useEnergy();
  const { minerals, gas } = combinedReading(data?.sources);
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
