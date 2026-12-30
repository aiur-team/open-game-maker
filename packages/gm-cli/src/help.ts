import type { GmCommand } from './command.js';
import { SHARED_FLAGS } from './flags.js';
import { match, type Registry } from './registry.js';

/** What a developer with a game folder and no studio uses, in the order they need it. The rest is the studio's. */
const DEVELOPER = [
  'start',
  'login',
  'whoami',
  'logout',
  'inbox',
  'work list',
  'chat read',
  'review ask',
  'new submit',
  'run',
  'test',
  'check',
  'check controls',
  'check audio',
  'check port',
  'shot',
  'sim',
  'skills list',
  'skills search',
  'skills show',
  'skills sync',
  'docs pattern',
  'prefs list',
  'assets search',
  'assets sheet',
  'assets info',
  'assets use',
  'assets register',
  'assets list',
];

const rows = (registry: Registry, names: string[]) => {
  const width = Math.max(0, ...names.map((name) => name.length));
  return names.map((name) => `  ${name.padEnd(width)}  ${registry.get(name)?.summary ?? ''}`);
};

export function listHelp(registry: Registry): string[] {
  return [
    'usage: gm <command> [args] [--json] [--limit N] [--fields a,b]',
    ...rows(
      registry,
      DEVELOPER.filter((name) => registry.has(name)),
    ),
    'gm work, gm chat and gm review list the other commands for tickets, chats and reviews',
    'gm game open gets the source of a game that exists; gm change submit and gm change status hand a change in',
    'gm publish brings a game to its players; gm versions and gm rollback show and restore what they got',
    'gm help <command> for flags; gm help studio for the commands that run a studio',
  ];
}

export function studioHelp(registry: Registry): string[] {
  const names = [...registry.keys()].filter((name) => !registry.get(name)?.hidden && !DEVELOPER.includes(name));
  return [
    'usage: gm <command> [args], on the host or in the repositories of a studio',
    ...rows(registry, names.sort()),
  ];
}

export function groupHelp(registry: Registry, group: string): string[] {
  const commands = [...registry.values()]
    .filter((command) => !command.hidden && command.name.startsWith(`${group} `))
    .sort((a, b) => a.name.localeCompare(b.name));
  const width = Math.max(...commands.map((command) => command.name.length));
  return [
    `usage: gm ${group} <command> [args]`,
    ...commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
  ];
}

/** At most 15 lines: usage, summary, the command's flags, the shared flags, one example. */
export function commandHelp(command: GmCommand): string[] {
  const flags = Object.entries(command.flags).map(([flag, def]) => {
    const arg = def.type === 'boolean' ? '' : ` <${def.type === 'number' ? 'n' : 'value'}>`;
    const fallback = def.default !== undefined && def.type !== 'boolean' ? ` (default ${String(def.default)})` : '';
    return `  --${flag}${arg}  ${def.help}${fallback}`;
  });
  const shared = Object.keys(SHARED_FLAGS)
    .filter((flag) => flag !== 'help')
    .map((flag) => `--${flag}`)
    .join(' ');
  return [
    `usage: gm ${command.name}${command.usage ? ` ${command.usage}` : ''}`,
    command.summary,
    ...flags,
    `  shared: ${shared} (limit default 10)`,
    ...(command.example ? [`example: gm ${command.example}`] : []),
  ].slice(0, 15);
}

/** What `gm help <target>` prints, or null for a command that does not exist. */
export function helpFor(registry: Registry, target: string[]): string[] | null {
  if (target.length === 0) return listHelp(registry);
  if (target.join(' ') === 'studio') return studioHelp(registry);
  const found = match(registry, target);
  return found && commandHelp(found.command);
}
