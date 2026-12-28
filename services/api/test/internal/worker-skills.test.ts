import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { skillPack } from '@ogm/game-repo-template';
import { afterAll, expect, it } from 'vitest';

import { readWorkerSkills } from '../../src/internal/worker-skills.js';

const shared = mkdtempSync(join(tmpdir(), 'ogm-worker-skills-'));
afterAll(() => rmSync(shared, { recursive: true, force: true }));
const put = (name: string) => {
  mkdirSync(join(shared, 'skills', name), { recursive: true });
  writeFileSync(join(shared, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\ntext\n`);
};

it("gives in-app agents the instance's skills, and core's alone when one cannot be loaded", () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  expect(readWorkerSkills(undefined, log)).toEqual(skillPack());
  put('gm-harbor');
  expect(readWorkerSkills(shared, log).files.map(({ path }) => path)).toContain('gm-harbor/SKILL.md');
  expect(lines).toEqual([]);

  /* Not only the errors the reader expects: here the configured checkout is a file. */
  expect(readWorkerSkills(join(shared, 'skills/gm-harbor/SKILL.md'), log)).toEqual(skillPack());
  expect(lines.splice(0)).toHaveLength(1);

  put('gm-core');
  expect(readWorkerSkills(shared, log)).toEqual(skillPack());
  expect(JSON.parse(lines[0]!)).toMatchObject({
    event: 'instance_skills_left_out',
    error: expect.stringContaining('two skills are named gm-core'),
  });
});
