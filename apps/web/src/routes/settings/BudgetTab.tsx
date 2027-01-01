import { useSearchParams } from 'react-router';

import { GlassSegmented } from '../../components/glass';
import { EnergyAdmin } from '../../features/energy/EnergyAdmin';
import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { ResourceShares } from '../../features/energy/ResourcesScreen';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { AdminGate } from '../admin/AdminGate';
import { Budgets } from '../admin/Budgets';

const MINE = 'me';

/** What is left to build with. An admin also sees, limits and stops what the whole app spends, which opens first. */
export function BudgetTab() {
  const account = useCapability();
  const [search, setSearch] = useSearchParams();
  const admin = realRole(account.data) === 'admin';
  const everyone = admin && search.get('for') !== MINE;
  return (
    <>
      {admin && (
        <GlassSegmented
          label="Whose budget"
          value={everyone ? 'everyone' : MINE}
          options={[
            { value: 'everyone', label: 'Everyone' },
            { value: MINE, label: 'Yours' },
          ]}
          onValueChange={(value) =>
            setSearch(
              (now) => {
                const next = new URLSearchParams(now);
                next.set('for', value);
                return next;
              },
              { replace: true },
            )
          }
        />
      )}
      {everyone ? (
        <AdminGate>
          <div className="admin-content">
            <Budgets />
            <ResourceShares of="everyone" />
            <EnergyAdmin />
          </div>
        </AdminGate>
      ) : (
        <>
          <EnergyScreen />
          <ResourceShares of="my-games" />
        </>
      )}
    </>
  );
}
