import { useContext } from 'react';

import { queryClient } from '../../app/query';
import { api, type ApiInit } from '../../lib/api/client';
import { myJobsQueryKey } from './jobs';
import { ChatConfirmationContext } from './useChatConfirmation';

import type { CommandReview } from '@ogm/contracts';

// One answer path for every surface: the job's Command route validates the option against the job's Command and
// calls aiur's canonical Decision API, so the inbox, the conversation modal and an inline Command card all agree.
// A review deck's answer also carries the whole like/dislike map, so aiur and the worker see what the creator rejected
// and why.
export async function answerJobCommand(
  jobId: string,
  commandId: string,
  // Absent when the review liked nothing.
  optionId: string | undefined,
  review?: CommandReview,
  expectedVersion?: number,
  options?: Pick<ApiInit, 'reauthenticate' | 'expectedUserId'>,
): Promise<void> {
  await api(`/jobs/${encodeURIComponent(jobId)}/commands/${encodeURIComponent(commandId)}/answer`, {
    method: 'POST',
    reauthenticate: true,
    ...options,
    json: {
      ...(optionId === undefined ? {} : { option_id: optionId }),
      ...(review === undefined ? {} : { review }),
      ...(expectedVersion === undefined ? {} : { expected_version: expectedVersion }),
    },
  });
  await queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
}

/** Answers from a message row; its chat confirms a missing sign-in in place. */
export function useChatAnswer() {
  const confirmation = useContext(ChatConfirmationContext);
  return (jobId: string, commandId: string, optionId: string, expectedVersion?: number): Promise<void> => {
    const answer = () =>
      answerJobCommand(jobId, commandId, optionId, undefined, expectedVersion, { reauthenticate: !confirmation });
    return confirmation ? confirmation.withConfirmation(answer) : answer();
  };
}
