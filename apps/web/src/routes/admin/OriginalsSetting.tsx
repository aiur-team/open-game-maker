import { useMutation, useQuery } from '@tanstack/react-query';

import { GlassPane } from '../../components/glass/Glass';
import { GlassCheckbox } from '../../components/glass/GlassForms';
import { adminKeys, adminRequest, invalidateAdmin } from './api';

type AssetSettings = { originals: 'licence' | 'members' };

// Instance-wide; off is `licence`, the default. Only an instance admin can read or change it.
export function OriginalsSetting() {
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
    <GlassPane className="admin-card admin-switch">
      <GlassCheckbox
        label="Let every maker and their agents download all original asset files"
        checked={settings.data.originals === 'members'}
        disabled={save.isPending}
        onChange={(event) => save.mutate(event.target.checked ? 'members' : 'licence')}
      />
      <p>
        When off, agents and asset downloads get only files whose licence lets them be passed on. The editor and the
        catalogue still show makers the others.
      </p>
      {save.isError && <p role="alert">Change could not be saved. Try again.</p>}
    </GlassPane>
  );
}
