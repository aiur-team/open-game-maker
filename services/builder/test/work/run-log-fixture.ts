import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Secrets and host details planted in every place a run log can carry them; none may reach a reader.
export const PLANTED = {
  githubToken: 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  apiKey: 'sk-ant-api03-planted0secret0value0123456789',
  password: 'hunter2-planted-password',
  awsKey: 'AKIAABCDEFGHIJKLMNOP',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwbGFudGVkIn0.c2lnbmF0dXJlcGxhbnRlZA',
  home: '/home/planted-user',
  tailnet: 'planted-node.tail1234.ts.net',
  email: 'planted.person@example.com',
  prompt: 'PRIVATE PROMPT: the worker instructions',
  output: 'RAW TOOL OUTPUT: 42 files changed',
  reasoning: 'PRIVATE REASONING about the ticket',
} as const;

const WORKSPACE = `${PLANTED.home}/.aiur/w/owner/game/12`;

const line = (event: unknown) => JSON.stringify(event);

// A Claude stream-json run: the prompt and tool results arrive as `user` events, the agent's turns as `assistant`.
function claudeRun(): string {
  const at = (second: number) => `2026-12-18T10:00:${String(second).padStart(2, '0')}.000Z`;
  const assistant = (second: number, content: unknown[]) =>
    line({ type: 'assistant', timestamp: at(second), message: { role: 'assistant', content } });
  return [
    line({ type: 'system', subtype: 'init', cwd: WORKSPACE, session_id: 's' }),
    line({ type: 'user', timestamp: at(1), message: { role: 'user', content: PLANTED.prompt } }),
    assistant(2, [{ type: 'thinking', thinking: PLANTED.reasoning }]),
    assistant(3, [{ type: 'text', text: `I will make the jump higher. Token ${PLANTED.githubToken} stays private.` }]),
    assistant(4, [{ type: 'tool_use', name: 'Read', input: { file_path: `${WORKSPACE}/src/jump.ts` } }]),
    assistant(5, [{ type: 'tool_use', name: 'Read', input: { file_path: `${WORKSPACE}/src/tunables.ts` } }]),
    line({
      type: 'user',
      timestamp: at(6),
      message: { role: 'user', content: [{ type: 'tool_result', content: PLANTED.output }] },
    }),
    assistant(7, [{ type: 'tool_use', name: 'Edit', input: { file_path: `${WORKSPACE}/src/jump.ts` } }]),
    assistant(8, [
      {
        type: 'tool_use',
        name: 'Bash',
        input: { command: `GITHUB_TOKEN=${PLANTED.githubToken} pnpm --filter @ogm/game test` },
      },
    ]),
    assistant(9, [
      {
        type: 'text',
        text:
          `Tests pass. Logs are in ${WORKSPACE}/out.log and ${PLANTED.home}/notes.txt; preview on ` +
          `https://${PLANTED.tailnet}:8443 and mail ${PLANTED.email}. password=${PLANTED.password} ` +
          `key ${PLANTED.apiKey} aws ${PLANTED.awsKey} jwt ${PLANTED.jwt}\n\`\`\`\n${PLANTED.output}\n\`\`\``,
      },
    ]),
    assistant(10, [{ type: 'tool_use', name: 'Bash', input: { command: 'gm review post --ticket 12' } }]),
    line({ type: 'system', subtype: 'code_change_published', action: 'created', identifier: '77', written_at: at(11) }),
    assistant(12, [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [] } }]),
    line({ type: 'result', subtype: 'success', result: PLANTED.output }),
    'not json',
  ].join('\n');
}

// A Codex `exec --json` run: no times of its own, so lines are placed across the run's span.
function codexRun(): string {
  return [
    line({ type: 'thread.started', thread_id: 't' }),
    line({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: PLANTED.reasoning } }),
    line({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Picking up the review notes.' } }),
    line({
      type: 'item.completed',
      item: {
        id: 'i2',
        type: 'command_execution',
        command: `/bin/bash -lc 'git push origin HEAD'`,
        aggregated_output: PLANTED.output,
      },
    }),
    line({ type: 'item.completed', item: { id: 'i3', type: 'command_execution', command: 'gh pr ready 77' } }),
    line({ type: 'turn.completed' }),
  ].join('\n');
}

/** A launcher state folder holding two runs of `owner/game#12` and a folder for another repository's #12. */
export function runLogFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'run-logs-'));
  const ticket = join(dir, 'core-12');
  mkdirSync(ticket);
  writeFileSync(join(ticket, 'prepare.log'), `reuse ${WORKSPACE}\nworkspace=${WORKSPACE} branch=aiur/12\n`);
  writeFileSync(join(ticket, 'prompt-20261218T100000Z.md'), PLANTED.prompt);
  writeFileSync(join(ticket, 'run-20261218T100000Z.jsonl'), claudeRun());
  writeFileSync(join(ticket, 'run-20261218T110000Z.jsonl'), codexRun());
  writeFileSync(
    join(ticket, 'runs.tsv'),
    '20261218T100000Z\tcold\t2026-12-18T10:00:00Z\t2026-12-18T10:30:00Z\t0\tclaude:s\n' +
      '20261218T110000Z\tresume\t2026-12-18T11:00:00Z\t2026-12-18T11:40:00Z\t1\tt\n',
  );
  const other = join(dir, 'og-12');
  mkdirSync(other);
  writeFileSync(join(other, 'prepare.log'), `workspace=${PLANTED.home}/.aiur/w/owner/other/12\n`);
  writeFileSync(
    join(other, 'run-20261218T120000Z.jsonl'),
    line({ type: 'item.completed', item: { id: 'x', type: 'agent_message', text: 'Another repository' } }),
  );
  return dir;
}
