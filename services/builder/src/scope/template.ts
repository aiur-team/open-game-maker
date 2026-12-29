import { createHash } from 'node:crypto';

import type { ScopeChoices } from '@ogm/contracts';
import { audioDirectionText, hasAudioDirection } from '@ogm/contracts';
import { fontChoiceLines } from './font-choices.js';
import { assetPreferenceLines } from './asset-preferences.js';

export type ScopeTicketInput = {
  jobId: string;
  sessionId: string;
  choices: ScopeChoices;
  // The daemon's lifecycle-label prefix: a game daemon's scope ticket carries `<game-slug>:todo`, never `agent:todo`.
  labelPrefix?: string;
};

export function renderScopeTicket(input: ScopeTicketInput): {
  title: string;
  body: string;
  sig: string;
  labels: string[];
} {
  const title = `Scope: ${plain(input.choices.genre)} ${plain(input.choices.vibe)} game`.slice(0, 80);
  const choices = [
    `- Genre: ${plain(input.choices.genre)}`,
    `- Vibe: ${plain(input.choices.vibe)}`,
    `- Family: ${plain(input.choices.family)}`,
    `- World: ${plain(input.choices.world)}`,
    `- Players: ${input.choices.players}`,
    `- Point of view: ${plain(input.choices.pov)}`,
    ...(hasAudioDirection(input.choices.audio)
      ? [`- Audio direction: ${plain(audioDirectionText(input.choices.audio))}`]
      : []),
    ...fontChoiceLines(input.choices.fonts, plain),
    ...assetPreferenceLines(input.choices.assetPreferences),
    ...(input.choices.other === undefined ? [] : [`- Other: ${plain(input.choices.other)}`]),
  ].join('\n');
  const file = `.gm/scope/${input.sessionId}.json`;
  const unsigned = [
    `Talk through a small game scope using these creation choices:\n\n${choices}`,
    '## Scope\n\nUse the build chat as `gm-new-game` describes. There is no question cap; a vague brief gets about ten clearly different takes from the pack catalog. Agree one scope with the creator.',
    `## Acceptance\n\n- \`${file}\` written with \`gm scope done\` and committed in this pull request\n- Run \`gm scope done --file ${file}\` after writing it\n- The agreed scope contains build tickets and does not implement game code`,
    '## Load skills\n- gm-scope-options',
  ].join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  return {
    title,
    body: `${unsigned}\n\n<!-- gm-job:${input.jobId} gm-ticket:scope gm-sig:${sig} gm-scope:${input.sessionId} -->`,
    sig,
    labels: ['complexity:1', `feature:gm-${input.jobId}`, `${input.labelPrefix ?? 'agent'}:todo`],
  };
}

function plain(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
