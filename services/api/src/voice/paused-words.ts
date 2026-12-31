import type { Job } from '@ogm/contracts';

/** What a voice call says about a paused build: what it waits for, and what it adds to the budget line. */
export const pausedWords = (reason: Job['pausedReason']): { waitingOn: string; budget: string } =>
  reason === 'admin'
    ? {
        waitingOn: 'Build paused by an admin: its work is kept, and it goes on when they turn the agents back on',
        budget: '',
      }
    : {
        waitingOn: 'Build paused at its reservation: ask an admin to raise it, or trim',
        budget: 'Build paused at its reservation. ',
      };
