import {
  ALIASES_PATH,
  CAPABILITIES_PATH,
  parseCapabilities,
  parseRoles,
  parseSkillAliases,
  ROLES_PATH,
  routeAsk,
  routeLabels,
  skillsConfig,
  type SkillPack,
} from '@ogm/game-repo-template';

const UI_ROLES = ['role:ui', 'role:design'];

export function createFeatureRoleRouter(pack: SkillPack) {
  const capabilityFile = pack.files.find(({ path }) => path === CAPABILITIES_PATH);
  const rolesFile = pack.files.find(({ path }) => path === ROLES_PATH);
  const capabilities = capabilityFile ? parseCapabilities(capabilityFile.content) : [];
  const aliasFile = pack.files.find(({ path }) => path === ALIASES_PATH);
  const aliases = aliasFile ? parseSkillAliases(aliasFile.content) : {};
  const roles = rolesFile ? parseRoles(rolesFile.content, aliases) : [];
  const config = skillsConfig(roles, [{ slug: 'feature' }], aliases);
  // A creator's feature is work on a game; its words ("the script", "a chat line") never make it OGM's own software.
  const gameRoles = new Set(roles.filter(({ area }) => area !== 'area:software').map(({ label }) => label));
  const skillsByRole = new Map(roles.map(({ label, skills }) => [label, skills]));
  const gameSkills = config.by_label['game:feature']!;
  const phaseSkills = Object.entries(config.by_label)
    .filter(([label]) => label.startsWith('phase:'))
    .map(([, skills]) => skills);
  const sets = pack.discovery.map(({ name }) => name).filter((name) => name.startsWith('gm-set-'));
  const requiredSkills = new Set([
    ...gameSkills,
    ...phaseSkills.flat(),
    ...roles.flatMap(({ skills }) => skills),
    ...sets,
  ]);
  const sizes = instructionSizes(pack, requiredSkills);
  const bytesFor = (skills: Iterable<string>) => {
    let bytes = 0;
    for (const skill of skills) bytes += sizes.get(skill) ?? Infinity;
    return bytes;
  };
  const largestSetBytes = Math.max(0, ...sets.map((name) => bytesFor([name])));

  return (
    title: string,
    criteria: readonly string[],
    skills: readonly string[],
    includeGameSkills = false,
  ): string[] => {
    const explicit = [...new Set(skills.filter((label) => skillsByRole.has(label)))];
    const candidates = explicit.length
      ? explicit
      : routeLabels(routeAsk([title, ...criteria].join('\n'), capabilities)).filter((label) => gameRoles.has(label));
    const ranked = [
      ...UI_ROLES.filter((label) => candidates.includes(label)),
      ...candidates.filter((label) => !UI_ROLES.includes(label)),
    ];
    const selected: string[] = [];
    // Standard fleet daemons do not map the game label to skills.
    let loaded = new Set(includeGameSkills ? gameSkills : []);
    const setBytes = includeGameSkills ? largestSetBytes : 0;
    for (const label of ranked) {
      const candidate = new Set([...loaded, ...skillsByRole.get(label)!]);
      // These labels persist as the ticket advances, but only one phase's skills load at a time.
      const fits = phaseSkills.every(
        (phase) => bytesFor(new Set([...candidate, ...phase])) + setBytes <= config.preload_max_bytes,
      );
      if (!fits) continue;
      selected.push(label);
      loaded = candidate;
    }
    return selected;
  };
}

function instructionSizes(pack: SkillPack, required: ReadonlySet<string>): Map<string, number> {
  const byPath = new Map(
    pack.discovery.filter(({ name }) => required.has(name)).map(({ name, target }) => [`${target}/SKILL.md`, name]),
  );
  const sizes = new Map<string, number>();
  for (const { path, content } of pack.files) {
    const name = byPath.get(path);
    if (name !== undefined) sizes.set(name, Buffer.byteLength(content));
  }
  return sizes;
}
