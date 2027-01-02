import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton } from '../../components/glass';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { ConnectAgentDialog } from './ConnectAgentDialog';

/** For makers and admins, whether or not an agent is signed in. */
export function ConnectAgent() {
  const account = useCapability();
  const [open, setOpen] = useState(false);
  if (realRole(account.data) === 'player') return null;
  return (
    <>
      <GlassButton tone="create" labelStyle="display" glow block onClick={() => setOpen(true)}>
        <Icon name="plus" />
        Connect an agent
      </GlassButton>
      {open && <ConnectAgentDialog onClose={() => setOpen(false)} />}
    </>
  );
}
