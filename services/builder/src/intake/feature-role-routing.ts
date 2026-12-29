import {
  ALIASES_PATH,
  CAPABILITIES_PATH,
  currentLabels,
  parseCapabilities,
  parseLabelAliases,
  parseRoles,
  parseSkillAliases,
  ROLES_PATH,
  routeAsk,
  routeLabels,
  skillsConfig,
  type SkillPack,
} from '@ogm/game-repo-template';

export function createFeatureRoleRouter(pack: SkillPack) {
  const capabilityFile = pack.files.find(({ path }) => path === CAPABILITIES_PATH);
  const rolesFile = pack.files.find(({ path }) => path === ROLES_PATH);
  const capabilities = capabilityFile ? parseCapabilities(capabilityFile.content) : [];
  const aliasFile = pack.files.find(({ path }) => path === ALIASES_PATH);
  const aliases = aliasFile ? parseSkillAliases(aliasFile.content) : {};
  const oldLabels = aliasFile ? parseLabelAliases(aliasFile.content) : {};
  const roles = rolesFile ? parseRoles(rolesFile.content, aliases) : [];
  const config = skillsConfig(roles, [{ slug: 'feature' }], aliases);
  // A creator's feature is work on a game; its words ("the script", "a chat line") never make it OGM's own software.
  const gameLabels = new Set(
    roles.filter(({ area }) => area !== 'area:software').flatMap(({ label, area }) => [label, area]),
  );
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
    const named = currentLabels(skills, oldLabels).filter(
      (label) => /^(?:role|area):/.test(label) && config.by_label[label],
    );
    const labels = named.length
      ? named
      : routeLabels(routeAsk([title, ...criteria].join('\n'), capabilities)).filter((label) => gameLabels.has(label));
    const candidates = labels.filter((label) => skillsByRole.has(label));
    // Words or a hint too broad for a role still name the area, where the implementer picks.
    if (!candidates.length) return labels.filter((label) => label.startsWith('area:')).slice(0, 1);
    const ranked = [
      ...candidates.filter((label) => label === 'role:ui'),
      ...candidates.filter((label) => label !== 'role:ui'),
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
