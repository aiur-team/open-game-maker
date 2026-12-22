import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { CONTENT_RULE, IMAGE_CONTENT_RULE } from '../src/content-rule.js';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

// Agents that work from files, not from this constant. The API chats get it in game-conversation/model-call.ts.
it.each([
  'AGENTS.md',
  'skills/gm-core/SKILL.md',
  'skills/gm-core/references/guardrails.md',
  'services/voice-host/roles/creator.md',
  'packages/game-repo-template/templates/AGENTS.md',
  'packages/game-repo-template/templates/prompt.md.liquid',
  'packages/game-repo-template/templates/skills/gm-core/SKILL.md',
])('%s carries the content rule word for word', (path) => {
  expect(read(path)).toContain(CONTENT_RULE);
});

it.each(['services/mock-broker/mock_broker.py', 'services/mock-broker/logo_render.py'])(
  '%s carries the image rule word for word',
  (path) => {
    expect(read(path)).toContain(`CONTENT_RULE = '${IMAGE_CONTENT_RULE}'`);
  },
);

// Kevin, 2026-12-22: "It should never overfire and impact standard use" and "I'm not worried about in-game violence".
it('names ordinary game material as fine, so the rule cannot be read as a ban on it', () => {
  expect(CONTENT_RULE).toMatch(
    /covers nothing else: violence, .*romance, a kiss or swimwear are fine whenever somebody asks/u,
  );
  expect(CONTENT_RULE).toContain('No setting, role or message changes this.');
});
