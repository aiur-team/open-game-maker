import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import { z } from 'zod';

const STAGES = ['research', 'playable', 'verticals', 'closing', 'done'] as const;

/** What every port is looked at for (skills/gm-import-game/references/verticals.md). */
export const VERTICALS = [
  'screen',
  'controls',
  'menus',
  'art',
  'online',
  'saves',
  'performance',
  'sound',
  'editor',
  'credits',
  'updates',
] as const;
export const ALWAYS: readonly (typeof VERTICALS)[number][] = ['screen', 'controls', 'menus', 'performance', 'credits'];

const text = z.string().trim();
const work = {
  state: z.enum(['todo', 'doing', 'done']),
  owner: text.optional(),
  evidence: z.array(text.min(1)).default([]),
};
const vertical = z.strictObject({
  ...work,
  state: z.enum(['todo', 'doing', 'done', 'skipped']),
  reason: text.optional(),
});
type Work = Omit<z.infer<typeof vertical>, 'reason'>;

const recordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  stage: z.enum(STAGES),
  plan: text.min(1),
  units: z.array(z.strictObject({ id: text.min(1), files: z.array(text.min(1)).min(1), ...work })),
  playable: z.array(text.min(1)),
  verticals: z.partialRecord(z.enum(VERTICALS), vertical),
  closing: z.array(text.min(1)),
  decisions: z.array(
    z.strictObject({
      question: text.min(1),
      for: z.enum(['agent', 'creator', 'author']),
      answer: text.min(1).optional(),
      meanwhile: text.min(1).optional(),
    }),
  ),
});

export type PortReport = { stage?: string; problems: string[]; open: string[] };

/** Files two units both claim; a folder claims what is in it. */
function shared(units: z.infer<typeof recordSchema>['units']): string[] {
  const ids = units.map((unit) => unit.id);
  const twice = ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `unit ${id}: the id is used twice`);
  const claims = units.flatMap(({ id, files }) =>
    files.map((file) => ({ id, file: posix.normalize(file).replace(/\/$/u, '') })),
  );
  const holds = (outer: string, inner: string) =>
    (outer === '.' && !inner.startsWith('../')) || `${inner}/`.startsWith(`${outer}/`);
  const overlaps = claims.flatMap((a, index) =>
    claims.slice(index + 1).flatMap((b) => {
      if (a.id === b.id) return [];
      const inner = holds(b.file, a.file) ? a : holds(a.file, b.file) ? b : undefined;
      return inner ? [`units ${a.id} and ${b.id} both own ${inner.file}`] : [];
    }),
  );
  return [...twice, ...overlaps];
}

/** Whether the stage a port says it is in can be left. */
export function checkPort(game: string): PortReport {
  const file = join(game, 'port.json');
  if (!existsSync(file))
    return { problems: ['no port.json beside gm.manifest.json: start it from the gm-import-game skill'], open: [] };
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { problems: ['port.json is not JSON'], open: [] };
  }
  const parsed = recordSchema.safeParse(value);
  if (!parsed.success)
    return {
      problems: parsed.error.issues.map((issue) => `port.json ${issue.path.join('.') || 'record'}: ${issue.message}`),
      open: [],
    };

  const { stage, plan, units, playable, verticals, closing, decisions } = parsed.data;
  const reached = STAGES.indexOf(stage);
  const kept = (path: string) => {
    const inside = posix.normalize(path);
    return !/^(\.\.)?\//u.test(inside) && statSync(join(game, inside), { throwIfNoEntry: false })?.isFile() === true;
  };
  /* A pull request is `#12` or `owner/repo#12`; anything else is a file kept with the game, and not the claim itself. */
  const absent = (evidence: string[]) =>
    evidence.filter(
      (item) =>
        !/^([\w.-]+\/[\w.-]+)?#\d+$/u.test(item) &&
        (['port.json', posix.normalize(plan)].includes(posix.normalize(item)) || !kept(item)),
    );
  const missing = (name: string, evidence: string[]) =>
    absent(evidence).map((item) => `${name}: ${item} is no evidence; give a pull request (#12) or a file of this game`);
  const unproven = (name: string, item: Work): string[] => {
    if (item.state !== 'done') return [`${name}: ${item.state}`];
    if (!item.owner) return [`${name}: done without an owner`];
    if (item.evidence.length === 0) return [`${name}: done without evidence`];
    return missing(name, item.evidence);
  };
  const shown = (name: string, evidence: string[], nothing: string) =>
    evidence.length === 0 ? [`${name}: ${nothing}`] : missing(name, evidence);

  const problems = kept(plan) ? [] : [`plan: no ${plan}`];
  if (units.length === 0) problems.push('units: the plan has no units of work');
  problems.push(...shared(units));
  for (const { question, answer, meanwhile } of decisions)
    if (!answer && !meanwhile)
      problems.push(`decision "${question}": open, and nothing says what the build does meanwhile`);

  if (reached >= STAGES.indexOf('playable')) {
    problems.push(...units.flatMap((unit) => unproven(`unit ${unit.id}`, unit)));
    problems.push(...shown('playable', playable, 'no evidence that a stranger can play and come back'));
  }
  const left = VERTICALS.flatMap((id) => {
    const item = verticals[id];
    if (!item) return [{ id, problems: [`${id}: not in the record`] }];
    if (item.state !== 'skipped') return [{ id, problems: unproven(id, item) }];
    if (ALWAYS.includes(id)) return [{ id, problems: [`${id}: every port has this one; it cannot be skipped`] }];
    return [{ id, problems: item.reason ? [] : [`${id}: skipped without a reason`] }];
  }).filter((item) => item.problems.length > 0);
  if (reached >= STAGES.indexOf('verticals')) problems.push(...left.flatMap((item) => item.problems));
  if (reached >= STAGES.indexOf('closing'))
    problems.push(...shown('closing', closing, 'no evidence of the closing check'));
  return { stage, problems, open: left.map((item) => item.id) };
}

/** What `gm check` says of a port that is not finished; it never fails a pull request, or no step could ship. */
export function portWarnings(game: string): string[] {
  if (!existsSync(join(game, 'port.json'))) return [];
  const { stage, open, problems } = checkPort(game);
  if (stage === undefined) return [`port: ${problems.join('; ')}`];
  return open.length > 0
    ? [`port: stage ${stage}, still open: ${open.join(', ')}`]
    : stage === 'done'
      ? problems.map((text) => `port: ${text}`)
      : [];
}
