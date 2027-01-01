import { useQuery } from '@tanstack/react-query';
import { catalogueWaveform, type Asset } from '../catalogue/api';

/** The waveform of a sound, which its page shows before the sound itself has loaded. */
export function useWaveform(asset: Asset | undefined): readonly number[] | undefined {
  const waves = asset?.waveform;
  const wave = useQuery({
    queryKey: ['catalogue-waveform', waves?.url],
    queryFn: ({ signal }) => catalogueWaveform(waves!.url, signal),
    enabled: !!waves && !waves.peaks,
  });
  return waves?.peaks ?? wave.data?.peaks;
}
