import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { JobModelSettings, MemberJob } from '@ogm/contracts';

import { useConversation } from './conversation';
import { JobConversationModal } from './JobConversationModal';

const state = vi.hoisted(() => ({
  userId: 'admin',
  canAdmin: true,
  modelSettings: { configuredRoutes: null } as JobModelSettings,
  jobs: [] as Array<{
    id: string;
    gameId: string;
    branchId: string;
    creatorId?: string;
    aiurIssueNumber: number | null;
    state: MemberJob['state'];
    pausedReason?: MemberJob['pausedReason'];
    reservationUnits?: number;
    usageUnits?: number;
    reservationUsedPercent?: number;
    plan: { title: string };
  }>,
}));

vi.mock('./jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./jobs')>()),
  useMyJobs: () => ({ jobs: state.jobs, active: state.jobs, games: [] }),
  myJobsQueryKey: ['build-chat', 'jobs'],
}));

vi.mock('../../routes/admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { capability: 'creator', platformRole: state.canAdmin ? 'admin' : 'none' },
  }),
}));

vi.mock('../worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: state.canAdmin ? { games: [{ id: 'g_2' }] } : null }),
}));

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: state.userId } } }),
}));

vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: vi.fn(() => () => undefined),
}));

export const calls: Array<{ url: string; method: string; body: unknown }> = [];

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  state.userId = 'admin';
  state.canAdmin = true;
  state.modelSettings = { configuredRoutes: null };
  state.jobs = [
    {
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      aiurIssueNumber: 478,
      state: 'running',
      plan: { title: 'Moon gate' },
    },
  ];
  useConversation.setState({ jobId: undefined, task: undefined, taskTab: undefined });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const url = String(input);
      const body = url.endsWith('/jobs')
        ? { jobId: 'j_new', state: 'admitted' }
        : url.endsWith('/conversation') && init?.method !== 'POST'
          ? { messages: [], workerUnavailable: false }
          : url.endsWith('/detail')
            ? { title: 'Moon gate', status: 'working', media: [], timeline: [] }
            : url.endsWith('/stills')
              ? { stills: [], pending: 0 }
              : url.endsWith('/model-settings')
                ? state.modelSettings
                : { status: 'answered' };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The modal, loaded after the stand-ins above: import this file before anything else from build-chat. */
export const jobModal = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => (
  <QueryClientProvider client={client}>
    <JobConversationModal />
  </QueryClientProvider>
);
export const renderModal = () => render(jobModal());
export { state };
