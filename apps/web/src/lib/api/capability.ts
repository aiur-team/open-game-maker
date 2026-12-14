import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';

import { api } from './client';
import { useSession } from './session';
import { applyViewAs, useViewAs } from './view-as';

type Account = {
  capability: 'creator' | 'player';
  platformRole?: 'maintainer' | 'admin' | 'qa' | 'none';
  requireGameGrants: boolean;
  name: string;
  nameSetupRequired: boolean;
};

function useAccountQuery<T>(select: (account: Account) => T) {
  const { data: session } = useSession();
  const userId = session?.user.id;
  return useQuery({
    queryKey: ['account-capability', userId],
    queryFn: ({ signal }) => api<Account>('/me', { signal }),
    select,
    enabled: Boolean(userId),
    staleTime: 1_000,
    refetchOnWindowFocus: false,
  });
}

/** The account as the app shows it: lowered to the role chosen in "View the app as". */
export function useCapability() {
  const { data: session } = useSession();
  const viewAs = useViewAs(session?.user.id);
  return useAccountQuery(useCallback((account: Account) => applyViewAs(account, viewAs), [viewAs]));
}

const asIs = (account: Account) => account;

/** The account's real role, whatever it is viewing the app as. */
export function useRealAccount() {
  return useAccountQuery(asIs);
}

export function useCreatorCapability(): boolean {
  return useCapability().data?.capability === 'creator';
}
