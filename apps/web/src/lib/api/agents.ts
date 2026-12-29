import { useQuery } from '@tanstack/react-query';

import {
  agentSignInPath,
  agentsPath,
  type AgentListResponse,
  type AgentScope,
  type AgentSignInDetails,
} from '@ogm/contracts/agents';

import { api, optionalApi } from './client';
import { useSession } from './session';

export const agentsQueryKey = (userId: string | undefined) => ['agents', userId] as const;

/** The user's signed-in agents; `available: false` while this Open Game Maker lets no agent sign in. */
export function useAgents() {
  const { data: session } = useSession();
  const queryKey = agentsQueryKey(session?.user.id);
  const agents = useQuery({
    queryKey,
    queryFn: ({ signal }) => optionalApi<AgentListResponse>(agentsPath(), { signal }),
    enabled: Boolean(session?.user.id),
  });
  return { agents, queryKey };
}

export const endAgent = (agentId: string) => api<void>(agentsPath(agentId), { method: 'DELETE' });

export const readAgentSignIn = (userCode: string, signal?: AbortSignal) =>
  api<AgentSignInDetails>(agentSignInPath(userCode), { signal });

export const approveAgentSignIn = (userCode: string, scopes: AgentScope[]) =>
  api<void>(agentSignInPath(userCode, 'approve'), { method: 'POST', json: { scopes } });

export const refuseAgentSignIn = (userCode: string) =>
  api<void>(agentSignInPath(userCode, 'refuse'), { method: 'POST' });
