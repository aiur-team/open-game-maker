import { readFileSync } from 'node:fs';

import type { ScopeChoices } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { renderScopeTicket } from '../../src/scope/template.js';

const choices = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/scope/choices.json', import.meta.url), 'utf8'),
) as ScopeChoices;

describe('scope ticket template', () => {
  it('carries the selected game text font into the scope request', () => {
    const issue = renderScopeTicket({
      jobId: 'j_1',
      sessionId: 's_1',
      choices: {
        ...choices,
        fonts: {
          gameText: { assetId: 't1:fonts/body@1', family: 'Alegreya', bold: false, italic: true },
        },
      },
    });
    expect(issue.body).not.toContain('Title font:');
    expect(issue.body).toContain('- Game text font: Alegreya [t1:fonts/body@1] (italic)');
  });

  it('counts visual and audio preferences without exposing their IDs, names or notes in the issue', () => {
    const issue = renderScopeTicket({
      jobId: 'j_1',
      sessionId: 's_1',
      choices: {
        ...choices,
        assetPreferences: [
          { id: 'folder:props', name: 'Secret props', review: 'want', categoryPath: ['visual', 'furniture'] },
          { id: 'track:march@1', name: 'March', review: 'avoid' },
          { id: 'track:waltz@1', name: 'Waltz', note: 'Only in menus' },
        ],
      },
    });
    expect(issue.body).toContain('Asset preferences: 1 liked, 1 disliked, 1 with notes.');
    expect(issue.body).not.toMatch(/folder:props|Secret props|track:march|Only in menus|furniture/);
  });

  it('renders the scope marker, skill, acceptance, and final label set', () => {
    const issue = renderScopeTicket({
      jobId: 'j_88000000-0000-4000-8000-000000000001',
      sessionId: 's_88000000-0000-4000-8000-000000000001',
      choices,
      labelPrefix: 'castle-run',
    });

    expect(issue.title).toBe('Scope: platformer cozy game');
    expect(issue.title.length).toBeLessThanOrEqual(80);
    expect(issue.body).toContain('gm-job:j_88000000-0000-4000-8000-000000000001');
    expect(issue.body).toContain('gm-ticket:scope');
    expect(issue.body).toContain('- Audio direction: chiptune, playful');
    expect(issue.body).toContain('- Game text font: Use the game text font in the agreed plan');
    expect(issue.body).toContain('gm-scope:s_88000000-0000-4000-8000-000000000001');
    expect(issue.body).toContain('## Load skills\n- gm-scope-options');
    /* #4684: the ticket capped the conversation at five questions; the creator wants no cap and about ten takes. */
    expect(issue.body).not.toContain('at most five questions');
    expect(issue.body).toContain('There is no question cap');
    expect(issue.body).toContain('about ten clearly different takes');
    expect(issue.body).toContain(
      '`.gm/scope/s_88000000-0000-4000-8000-000000000001.json` written with `gm scope done`',
    );
    expect(issue.labels).toEqual([
      'complexity:1',
      'feature:gm-j_88000000-0000-4000-8000-000000000001',
      'castle-run:todo',
    ]);
  });
});
