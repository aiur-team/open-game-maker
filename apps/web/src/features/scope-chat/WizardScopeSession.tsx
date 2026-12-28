import { useContext, useState, type ReactNode } from 'react';
import type { ScopeChoices } from '@ogm/contracts';
import { resumingTransport } from './resuming-transport';
import { ScopeSessionContext, useScopeSendState } from './ScopeSessionContext';
import type { ScopeTransport } from './transport';
import { useScopeSession } from './useScopeSession';
import { WizardMemoryContext } from './wizard-memory';

/** The draft lives with the wizard, starting only when Talk first receives the choices. */
export function WizardScopeSession({ choices, children }: { choices?: ScopeChoices; children: ReactNode }) {
  const memory = useContext(WizardMemoryContext);
  const [transport] = useState(() => resumingTransport(memory));
  const [saved, setSaved] = useState<{ key: string; choices: ScopeChoices }>();
  const key = choices && JSON.stringify(choices);
  const active = choices && key !== undefined && key !== saved?.key ? { key, choices } : saved;
  if (active !== saved) setSaved(active);
  if (!active) return children;
  // Returning with changed choices needs a fresh conversation, including its queue and plan readiness.
  return (
    <ScopeSessionOwner key={active.key} choices={active.choices} transport={transport}>
      {children}
    </ScopeSessionOwner>
  );
}

function ScopeSessionOwner({
  choices,
  transport,
  children,
}: {
  choices: ScopeChoices;
  transport: ScopeTransport;
  children: ReactNode;
}) {
  const session = useScopeSession('new-draft', choices, transport);
  const sendState = useScopeSendState();
  return <ScopeSessionContext.Provider value={{ ...session, ...sendState }}>{children}</ScopeSessionContext.Provider>;
}
