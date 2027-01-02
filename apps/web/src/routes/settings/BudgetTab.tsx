import { useSearchParams } from 'react-router';

import { GlassSegmented } from '../../components/glass';
import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { UsedByGame, UsedByPerson } from '../../features/energy/UsedBy';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { AdminGate } from '../admin/AdminGate';
import { AdminError } from '../admin/AdminError';
import { BuildLimits } from '../admin/BuildLimits';
import { ProviderCosts } from '../admin/costs/ProviderCosts';
import { useAdminCosts } from '../admin/costs/useCosts';
import './budget.css';

const MINE = 'me';

/** What is left to build with. An admin also sees, limits and stops what the whole app spends, which opens first. */
export function BudgetTab() {
  const account = useCapability();
  const [search, setSearch] = useSearchParams();
  const admin = realRole(account.data) === 'admin';
  const everyone = admin && search.get('for') !== MINE;
  return (
    <div className="budget" data-everyone={everyone || undefined}>
      {admin && (
        <GlassSegmented
          label="Whose budget"
          rim="glass"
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
          <Everyone />
        </AdminGate>
      ) : (
        <>
          <div className="budget-mine">
            <EnergyScreen />
          </div>
          <UsedByGame />
        </>
      )}
    </div>
  );
}

function Everyone() {
  const costs = useAdminCosts();
  if (costs.isPending) return <p role="status">Loading…</p>;
  if (costs.isError) return <AdminError errors={[costs.error]} />;
  return <ProviderCosts costs={costs.data} people={<UsedByPerson />} limits={<BuildLimits />} />;
}
