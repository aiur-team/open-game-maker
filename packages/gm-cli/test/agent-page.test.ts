import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { COMMANDS_DIR, loadCommands } from '../src/cli.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(`${root}${path}`, 'utf8');
const page = read('apps/web/public/agent.md');

it('stays short, and /llms.txt points to it', () => {
  expect(page.split(/\s+/u).length).toBeLessThan(1800);
  expect(read('apps/web/public/llms.txt')).toContain('](/agent.md)');
});

it('names the MCP server of the app', () => {
  expect(page).toContain('`<the app>/api/v1/mcp`');
});

it('names only skills and commands that exist', async () => {
  const skills = [...page.matchAll(/`(gm-[a-z0-9-]+)`/gu)].map((match) => match[1]!);
  expect(skills).toContain('gm-new-game');
  for (const skill of skills) expect(existsSync(`${root}skills/${skill}/SKILL.md`), skill).toBe(true);

  const commands = await loadCommands(COMMANDS_DIR);
  const named = [...page.matchAll(/(?:`|^)gm ([a-z]+(?: [a-z]+)?)/gmu)].map((match) => match[1]!);
  for (const name of ['skills show', 'skills route', 'skills role', 'skills search']) expect(named).toContain(name);
  for (const name of named)
    expect(commands.has(name) || commands.has(name.split(' ')[0]!) || name === 'help', `gm ${name}`).toBe(true);
});

it('gives the install command the release workflow serves', () => {
  const install = 'npm install -g https://github.com/aiur-team/open-game-maker/releases/latest/download/gm.tgz';
  for (const path of ['apps/web/public/agent.md', 'README.md', 'docs/ops/core-packages.md'])
    expect(read(path), path).toContain(install);
  const workflow = read('.github/workflows/publish-core-packages.yml');
  expect(workflow).toContain('release/gm.tgz release/SHA256SUMS');
  // The voice host needs Elixir, which these jobs don't have; its build ended the first release run.
  const builds = workflow.split('\n').filter((line) => line.includes('run build'));
  expect(builds.length).toBeGreaterThan(0);
  for (const line of builds) expect(line).toContain("--filter '!@ogm/voice-host'");
});
