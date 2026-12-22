import { execFileSync } from 'node:child_process';

import type { Github, Pull } from './core-batch-github.ts';
import { reconcileStacks, type MergedPull, type Origin, type RestackApi } from './restack.ts';

export function restackOpen(
  github: Github,
  open: Pull[],
  main: string,
  remote: string,
  state: string,
  dryRun: boolean,
) {
  if (process.env.CORE_BATCH_RESTACK !== '1') return { open, held: new Set<number>() };
  const { changed, held } = reconcileStacks({ open, main, remote, state, api: restackApi(github), dryRun });
  return { open: changed ? github.pulls() : open, held };
}

export function restackApi(github: Github): RestackApi {
  const [owner, name] = github.repo.split('/');
  if (!owner || !name) throw new Error('invalid repository name');
  const candidate = (pull: Pull) => github.candidate({ ...pull, base: { ...pull.base, ref: 'main' } }, true, false);
  return {
    repo: github.repo,
    origins(numbers) {
      const origins = new Map<number, Origin>();
      for (let offset = 0; offset < numbers.length; offset += 50) {
        const batch = numbers.slice(offset, offset + 50);
        if (batch.some((number) => !Number.isSafeInteger(number) || number < 1)) throw new Error('invalid PR number');
        const fields = batch
          .map(
            (number) =>
              `p${number}:pullRequest(number:${number}){timelineItems(last:1,itemTypes:[BASE_REF_CHANGED_EVENT,AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]){nodes{__typename ... on BaseRefChangedEvent{id previousRefName currentRefName createdAt} ... on AutomaticBaseChangeSucceededEvent{id oldBase newBase createdAt}}}}`,
          )
          .join(' ');
        const query = `query{repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){${fields}}}`;
        const response = JSON.parse(
          execFileSync('gh', ['api', 'graphql', '-f', `query=${query}`], {
            encoding: 'utf8',
            timeout: 60_000,
          }),
        ) as {
          data?: {
            repository?: Record<
              string,
              {
                timelineItems: { nodes: ({ __typename: string; oldBase?: string; newBase?: string } & Origin)[] };
              } | null
            >;
          };
          errors?: unknown[];
        };
        if (response.errors?.length || !response.data?.repository) throw new Error('could not read PR base history');
        for (const number of batch) {
          const node = response.data.repository[`p${number}`]?.timelineItems.nodes[0];
          if (node) {
            const previousRefName =
              node.__typename === 'AutomaticBaseChangeSucceededEvent' ? node.oldBase : node.previousRefName;
            const currentRefName =
              node.__typename === 'AutomaticBaseChangeSucceededEvent' ? node.newBase : node.currentRefName;
            if (!node.id || !node.createdAt || !previousRefName || !currentRefName)
              throw new Error(`could not read PR #${number} base history`);
            origins.set(number, { id: node.id, createdAt: node.createdAt, previousRefName, currentRefName });
          }
        }
      }
      return origins;
    },
    merged(ref) {
      return github.api<MergedPull[]>(`pulls?state=closed&head=${encodeURIComponent(`${owner}:${ref}`)}&per_page=100`);
    },
    pull: (number) => github.pull(number),
    ready: (pull) => Boolean(candidate(pull)?.owningTicket),
    note: (pull, body) => {
      let number = pull.number;
      try {
        // Candidate verifies ticket ownership; the actual base does not affect notification routing.
        number = candidate(pull)?.owningTicket ?? number;
      } catch {
        // Fall back to the PR when its owning ticket cannot be verified.
      }
      github.api(`issues/${number}/comments`, 'POST', { body });
    },
  };
}
