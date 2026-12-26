import { readFile, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';

import { assetProvenanceReceiptSchema, gameRelativePathSchema, provenanceOutputSchema } from '@ogm/contracts';
import { z } from 'zod';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { assetFolders } from '../../asset-game-paths.js';
import { readLock, sha256File } from '../../lock.js';
import { readRecipe } from '../../sprite-forge.js';
import { repeated } from '../assets/register.js';
import { cardsByDigest, inputSpec, pinInputs } from './lineage/inputs.js';
import {
  combine,
  finish,
  masterLineage,
  parentLineage,
  recipeLineage,
  sourceLineage,
  type Lineage,
  type MasterRecord,
} from './lineage/receipts.js';

const USAGE =
  '<output-path> (--recipe <recipe.json> | --master <master.json> | --parent <receipt.json>... | --source <id>...) [--reference <id>...] [--action <name>] [--out <file>]';
const FIX = `gm sprite-forge receipt ${USAGE}`;

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const masterSchema = z.object({
  schema: z.literal('generate2dsprite.master.v1'),
  route: z.string().min(1).max(120),
  files: z.object({
    master: z.object({ sha256: sha }),
    source: z.object({ sha256: sha }),
    prompt: z.object({ sha256: sha }).nullable(),
  }),
  references: z.array(
    z.object({ role: z.enum(['identity', 'style']), path: z.string(), sha256: sha.nullable().optional() }),
  ),
});

async function json(cwd: string, file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(resolve(cwd, file), 'utf8')) as unknown;
  } catch (error) {
    throw new UsageError(`cannot read ${file}: ${error instanceof Error ? error.message : 'unreadable'}`, FIX);
  }
}

function parsed<T>(schema: z.ZodType<T>, value: unknown, file: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new UsageError(`${file} is invalid at ${issue.path.join('.') || '(root)'}: ${issue.message}`, FIX);
  }
  return result.data;
}

/** Every lineage the flags name: a recipe, an approved master, earlier receipts and pack or lock files used as pixels. */
async function lineages(ctx: GmContext, flags: Record<string, unknown>): Promise<Lineage[]> {
  const found: Lineage[] = [];
  if (typeof flags.recipe === 'string') found.push(recipeLineage(await readRecipe(resolve(ctx.cwd, flags.recipe))));
  if (typeof flags.master === 'string') {
    const master = parsed(masterSchema, await json(ctx.cwd, flags.master), flags.master) as MasterRecord;
    found.push(masterLineage(master, await cardsByDigest(ctx)));
  }
  for (const file of repeated(flags.parent)) {
    found.push(parentLineage(parsed(assetProvenanceReceiptSchema, await json(ctx.cwd, file), file)));
  }
  const specs = [
    ...repeated(flags.source).map((value) => inputSpec(value, 'contributing')),
    ...repeated(flags.reference).map((value) => inputSpec(value, 'reference')),
  ];
  if (specs.length === 0) return found;
  const { inputs, missing } = await pinInputs(ctx, specs, await readLock(assetFolders(ctx.cwd).metadata));
  for (const id of missing) ctx.err(`${id}: no pinned file found; the receipt leaves it unresolved`);
  const sources = inputs.filter((input) => input.role === 'contributing');
  const references = inputs.filter((input) => input.role === 'reference');
  if (sources.length > 0) found.push(sourceLineage(sources));
  if (references.length > 0) {
    if (found.length === 0) throw new UsageError('--reference needs a lineage it guided', FIX);
    /* A reference only adds an input; it is not a selection the output was made from. */
    const last = found.pop()!;
    const unpinned = references.some((input) => input.pin === undefined);
    found.push({
      ...last,
      inputs: [...last.inputs, ...references],
      ...(unpinned ? { lineage: 'unresolved' as const } : {}),
    });
  }
  return found;
}

export const command: GmCommand = {
  name: 'sprite-forge receipt',
  summary: 'write the provenance receipt for a finished sprite or pack variant from its recipe, master or parents',
  usage: USAGE,
  example:
    'sprite-forge receipt art/sprites/hero-frame.png --parent hero-recolour.provenance.json --action crop --out hero-frame.provenance.json',
  flags: {
    recipe: { type: 'string', help: 'ogm.sprite-recipe/1 recipe whose selected output this file came from' },
    master: { type: 'string', help: 'generate2dsprite master.json whose approved master this file came from' },
    parent: { type: 'string', multiple: true, help: 'earlier receipt whose output this file was made from' },
    source: { type: 'string', multiple: true, help: 'card or lock id (<id>=<member> for one file) used as pixels' },
    reference: { type: 'string', multiple: true, help: 'card or lock id that only guided the style' },
    action: { type: 'string', help: 'the step that made this file from its selection: recolour, crop, sheet...' },
    kind: { type: 'string', default: 'sprite', help: 'output kind: sprite, texture, ui, model, anim, vfx, audio' },
    out: { type: 'string', help: 'write the receipt here instead of printing it' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide one output path', FIX);
    /* The receipt names the file as the lock will, which on an overlay fork is from the repository root. */
    const { files, from, prefix } = assetFolders(ctx.cwd);
    const typed = prefix ? relative(files, resolve(from, args[0]!)).replaceAll(sep, '/') : args[0]!;
    const path = gameRelativePathSchema.safeParse(typed);
    if (!path.success) throw new UsageError(`${args[0]} is not a game-relative path`, FIX);
    const found = await lineages(ctx, flags);
    if (found.length === 0) throw new UsageError('name what the output was made from', FIX);
    const action = typeof flags.action === 'string' ? flags.action : undefined;
    let sha256: string;
    try {
      sha256 = await sha256File(resolve(files, path.data));
    } catch {
      throw new UsageError(`${path.data} is not a readable file in this game`, FIX);
    }
    const output = parsed(provenanceOutputSchema, { kind: flags.kind, path: path.data, sha256 }, '--kind');
    const receipt = parsed(assetProvenanceReceiptSchema, finish(combine(found), output, action), 'receipt');
    const text = `${JSON.stringify(receipt, null, 2)}\n`;
    if (typeof flags.out === 'string') {
      await writeFile(resolve(ctx.cwd, flags.out), text, { flag: 'wx' });
      ctx.out(flags.out);
    } else ctx.out(text.trimEnd());
    return EXIT.ok;
  },
};
