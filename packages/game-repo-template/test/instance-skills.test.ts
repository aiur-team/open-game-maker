import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { SkillLayerError, skillPack } from '../src/index.js';

const work = mkdtempSync(join(tmpdir(), 'ogm-instance-skills-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
let made = 0;

const skill = (name: string, text = 'text') => `---\nname: ${name}\ndescription: about ${name}\n---\n${text}\n`;
function repository(files: Record<string, string>): string {
  const root = join(work, String((made += 1)));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
const core = () =>
  repository({
    'skills/skills.lock': '{"pack":"1.0.0"}',
    'skills/gm-core/SKILL.md': skill('gm-core'),
    'skills/vendor/set/gm-lights/SKILL.md': skill('gm-lights'),
  });

describe('the skills in-app agents get', () => {
  it("lists the instance's after core's, and changes the version with them", () => {
    const root = core();
    const shared = repository({ 'skills/gm-harbor/SKILL.md': skill('gm-harbor'), 'skills/README.md': 'notes' });
    const [plain, both] = [skillPack(root), skillPack(root, shared)];
    expect(both.files.map(({ path }) => path)).toEqual([...plain.files.map(({ path }) => path), 'gm-harbor/SKILL.md']);
    expect(both.discovery.map(({ name }) => name)).toContain('gm-harbor');
    expect(both.version).toMatch(/^1\.0\.0\+[0-9a-f]{16}\.[0-9a-f]{16}$/u);

    writeFileSync(join(shared, 'skills/gm-harbor/SKILL.md'), skill('gm-harbor', 'changed'));
    expect(skillPack(root, shared).version).not.toBe(both.version);
    expect(skillPack(root, repository({ 'README.md': 'no skills yet' }))).toEqual(plain);
  });

  it.each<[string, Record<string, string>, RegExp]>([
    ["a core skill's name", { 'skills/gm-core/SKILL.md': skill('gm-core') }, /two skills are named gm-core/u],
    ["a core folder's name without a skill", { 'skills/gm-core/extra.md': 'x' }, /two skills are named gm-core/u],
    ["a vendored skill's name", { 'skills/gm-lights/SKILL.md': skill('gm-lights') }, /two skills are named gm-lights/u],
    ["another skill's name inside", { 'skills/gm-harbor/SKILL.md': skill('gm-core') }, /calls itself gm-core/u],
    ['no name inside', { 'skills/gm-harbor/SKILL.md': 'text' }, /needs a name of small letters/u],
    [
      'two names inside',
      { 'skills/gm-harbor/SKILL.md': '---\nname: gm-harbor\nname: gm-core\n---\n' },
      /invalid YAML/u,
    ],
    [
      'an escaped name',
      { 'skills/gm-harbor/SKILL.md': '---\n"name": "gm\\u002dcore"\n---\n' },
      /calls itself gm-core/u,
    ],
    [
      'a skill inside it',
      { 'skills/gm-harbor/SKILL.md': skill('gm-harbor'), 'skills/gm-harbor/sub/SKILL.md': skill('gm-core') },
      /gm-harbor\/sub\/SKILL\.md is a skill inside a skill/u,
    ],
    [
      'a path the archive for agents cannot hold',
      { 'skills/gm-harbor/SKILL.md': skill('gm-harbor'), [`skills/gm-harbor/${'a'.repeat(95)}.md`]: 'x' },
      /is too long/u,
    ],
    ['a name the platform would not load', { 'skills/harbor/SKILL.md': skill('harbor') }, /starts with gm-/u],
    ['no SKILL.md', { 'skills/gm-harbor/notes.md': 'x' }, /has no SKILL\.md/u],
  ])('refuses an instance skill with %s', (_name, files, reason) => {
    const shared = repository(files);
    expect(() => skillPack(core(), shared)).toThrow(SkillLayerError);
    expect(() => skillPack(core(), shared)).toThrow(reason);
  });

  it('refuses links, which could show agents any file of the host', () => {
    const secret = repository({ 'gm-harbor/SKILL.md': skill('gm-harbor'), key: 'private' });
    const folder = repository({ 'skills/README.md': '' });
    symlinkSync(join(secret, 'gm-harbor'), join(folder, 'skills/gm-harbor'));
    expect(() => skillPack(core(), folder)).toThrow(/skills\/gm-harbor is a link/u);

    const file = repository({ 'skills/gm-harbor/SKILL.md': skill('gm-harbor'), 'skills/gm-harbor/a/b.md': '' });
    symlinkSync(join(secret, 'key'), join(file, 'skills/gm-harbor/a/key.md'));
    expect(() => skillPack(core(), file)).toThrow(/gm-harbor\/a\/key\.md is not a file/u);

    const whole = repository({ 'README.md': '' });
    symlinkSync(secret, join(whole, 'skills'));
    expect(() => skillPack(core(), whole)).toThrow(/is not a folder/u);
    expect(() => skillPack(core(), join(work, 'gone'))).toThrow(/is no checkout/u);
  });
});
