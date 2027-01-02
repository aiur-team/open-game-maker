import { useId } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { GlassRow, GlassSwitch } from '../../components/glass';
import { adminKeys, adminRequest, invalidateAdmin } from './api';

type AssetSettings = { originals: 'licence' | 'members' };

// Instance-wide; off is `licence`, the default. Only an instance admin can read or change it.
export function OriginalsSetting() {
  const label = useId();
  const settings = useQuery({
    queryKey: adminKeys.assets(),
    queryFn: () => adminRequest<AssetSettings>('/admin/assets'),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (originals: AssetSettings['originals']) =>
      adminRequest('/admin/assets', { method: 'PATCH', json: { originals } }),
    onSuccess: () => invalidateAdmin(adminKeys.assets()),
  });
  if (!settings.data) return null;
  return (
    <>
      <GlassRow className="settings-row">
        <span className="settings-grow" id={label}>
          Makers can download original files
        </span>
        <GlassSwitch
          material="canvas"
          aria-labelledby={label}
          checked={settings.data.originals === 'members'}
          disabled={save.isPending}
          onCheckedChange={(on) => save.mutate(on ? 'members' : 'licence')}
        />
      </GlassRow>
      {save.isError && <p role="alert">Change could not be saved. Try again.</p>}
    </>
  );
}
