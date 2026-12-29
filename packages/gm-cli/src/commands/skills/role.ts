import { areaText } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { areasFor, labelsFor, layeredCatalog, rolesFor } from '../../skills/catalog.js';
import { readMechanics } from '../../skills/design.js';
import { locateSkillPack } from '../../skills/pack.js';

export const command: GmCommand = {
  name: 'skills role',
  summary: "print a role's skills with the file to read for each, or an area's roles",
  usage: '<role or area>',
  example: 'skills role combat',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('gm skills role takes one role or area', 'gm help skills role');
    const asked = args[0]!;
    const full = asked.includes(':') ? asked : `role:${asked}`;
    const [now] = labelsFor(ctx.cwd, ctx.skillsDir, [full]);
    if (now !== full) ctx.err(`${full} is now ${now}`);
    const name = now === full ? asked : now!;
    const area = areasFor(ctx.cwd, ctx.skillsDir).find(({ label }) => [name, `area:${name}`].includes(label));
    if (area) {
      if (ctx.json) ctx.out(JSON.stringify(area));
      else areaText(area).forEach((line) => ctx.out(line));
      return EXIT.ok;
    }
    const roles = rolesFor(ctx.cwd, ctx.skillsDir);
    const role = roles.find(({ label }) => [name, `role:${name}`].includes(label));
    if (!role) throw new UsageError(`no role named ${name}`, `one of ${roles.map(({ label }) => label).join(', ')}`);
    const catalog = layeredCatalog(ctx);
    const skills = role.skills.map((skill) => ({
      name: skill,
      file: catalog.find((entry) => entry.name === skill)?.file ?? null,
    }));
    const { mechanics } = readMechanics(locateSkillPack(ctx.cwd, ctx.skillsDir));
    const count = mechanics.filter(({ roles: has }) => has.includes(role.label)).length;
    if (ctx.json) {
      ctx.out(JSON.stringify({ ...role, skills, mechanics: count }));
      return EXIT.ok;
    }
    ctx.out([role.label, role.area, role.work].filter(Boolean).join('  '));
    for (const skill of skills) ctx.out(`${skill.name}  ${skill.file ?? 'not installed here: gm skills sync'}`);
    const list = `  (gm skills search --kind mechanic ${role.label} --limit ${count})`;
    ctx.out(`${count} mechanics${count > 0 ? list : ''}`);
    return EXIT.ok;
  },
};
