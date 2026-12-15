import { QueryClient } from '@tanstack/react-query';

import { refetchOnWake } from '../lib/awake';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
      refetchOnWindowFocus: refetchOnWake,
    },
  },
});
