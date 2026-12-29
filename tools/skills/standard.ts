import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { parse } from 'yaml';

/*
 * The open Agent Skills standard (https://agentskills.io/specification), so that Claude Code, Codex and any other client
 * finds a skill the same way. A client may accept more; what only one accepts, another ignores or refuses.
 */
const FIELDS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const WHEN = /\b(?:use|load)\b[^.]*\b(?:when|whenever|if|for|before|after|on|to|first|this|only)\b/iu;
const CLIENT_TOOLS =
  /\b(?:AskUserQuestion|TodoWrite|WebFetch|WebSearch|NotebookEdit|MultiEdit|ExitPlanMode|apply_patch|update_plan|view_image|spawn_agent)\b|\b(?:Read|Write|Edit|Bash|Glob|Grep|Task|Agent|Skill) tool\b/u;

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist'].includes(entry.name) ? [] : files(path);
    return entry.isFile() ? [path] : [];
  });
}

/** Every folder under `root` that holds a skill, never through a link. */
export function skillFolders(root: string): string[] {
  return files(root)
    .filter((path) => basename(path) === 'SKILL.md')
    .map((path) => path.slice(0, -'/SKILL.md'.length));
}

const text = (value: unknown): value is string => typeof value === 'string';

function fieldProblems(folder: string, head: Record<string, unknown>): string[] {
  const { name, description, compatibility, metadata } = head;
  const allowedTools = head['allowed-tools'];
  const extra = Object.keys(head).filter((field) => !FIELDS.includes(field));
  const strings =
    metadata === undefined ||
    (typeof metadata === 'object' &&
      metadata !== null &&
      !Array.isArray(metadata) &&
      Object.values(metadata).every(text));
  return [
    ...(name === basename(folder) ? [] : [`name is ${String(name)}, not the folder's`]),
    ...(text(name) && NAME.test(name) && name.length <= 64 ? [] : ['name needs 1-64 small letters, digits, hyphens']),
    ...(text(description) && description.trim() !== '' && description.length <= 1024
      ? []
      : ['description needs 1-1024 characters']),
    ...(extra.length === 0 ? [] : [`not in the standard: ${extra.join(', ')} (put it under metadata)`]),
    ...(strings ? [] : ['metadata holds strings only']),
    ...(compatibility === undefined || (text(compatibility) && compatibility.length <= 500)
      ? []
      : ['compatibility needs at most 500 characters']),
    ...(allowedTools === undefined || text(allowedTools) ? [] : ['allowed-tools is one string']),
  ];
}

/**
 * What keeps a skill from loading alike in every client. `vendored` text is its author's: its fields are checked, its
 * wording is not.
 */
export function standardProblems(folder: string, vendored = false): string[] {
  const content = readFileSync(join(folder, 'SKILL.md'), 'utf8');
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content)?.[1];
  if (front === undefined) return ['SKILL.md does not start with front matter'];
  let head: Record<string, unknown>;
  try {
    head = (parse(front) ?? {}) as Record<string, unknown>;
  } catch (error) {
    return [`front matter is not valid YAML: ${(error as Error).message.split('\n')[0]}`];
  }
  const problems = fieldProblems(folder, head);
  const inside = skillFolders(folder).filter((path) => path !== folder);
  if (inside.length > 0) problems.push(`holds another skill: ${inside.map((path) => basename(path)).join(', ')}`);
  if (vendored) return problems;
  if (!WHEN.test(String(head.description))) problems.push('description does not say when to load it');
  for (const path of files(folder).filter((file) => file.endsWith('.md'))) {
    const tool = CLIENT_TOOLS.exec(readFileSync(path, 'utf8'))?.[0];
    if (tool) problems.push(`${path.slice(folder.length + 1)} names one client's tool: ${tool}`);
  }
  return problems;
}

/** Skills in `skills` that a client looking in `discovery` does not find. */
export function undiscovered(skills: string, discovery: string): string[] {
  return readdirSync(skills)
    .filter((name) => name.startsWith('gm-') && existsSync(join(skills, name, 'SKILL.md')))
    .filter((name) => !existsSync(join(discovery, name, 'SKILL.md')));
}
