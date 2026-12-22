import { fileURLToPath } from 'node:url';

import { BoundaryVerdict, profileSchema, type Profile } from '@ogm/contracts';
import { z } from 'zod';

import { EXIT, type GmContext } from '../command.js';
import { loadCommands } from '../registry.js';

const commandsDir = fileURLToPath(new URL('../commands/', import.meta.url));
const portableResult = z.object({
  ok: z.boolean(),
  profiles: z.array(profileSchema),
  findings: z.array(
    z.object({
      severity: z.enum(['warning', 'error']),
      code: z.string(),
      file: z.string(),
      line: z.number().int().optional(),
      message: z.string(),
    }),
  ),
});

async function runExportCheck(ctx: GmContext, name: string, flags: Record<string, string | boolean>, cwd: string) {
  const command = (await loadCommands(commandsDir)).get(name);
  if (!command || Object.keys(flags).some((flag) => !Object.hasOwn(command.flags, flag))) {
    throw new Error(`The ${name} command for portable export is unavailable`);
  }
  const output: string[] = [];
  const diagnostics: string[] = [];
  const status = await command.run(
    { ...ctx, cwd, json: true, out: (line) => output.push(line), err: (line) => diagnostics.push(line) },
    [],
    flags,
  );
  return { status, output: output.join('\n'), diagnostics };
}

function report<T extends z.ZodType>(schema: T, output: string, name: string): z.infer<T> {
  try {
    return schema.parse(JSON.parse(output) as unknown);
  } catch {
    throw new Error(`The ${name} command returned an invalid JSON report`);
  }
}

export async function checkExportRights(ctx: GmContext, cwd: string) {
  const name = 'check assets';
  const child = await runExportCheck({ ...ctx, inventorySourceRoot: ctx.cwd }, name, { export: 'shareable' }, cwd);
  const verdict = report(BoundaryVerdict, child.output, name);
  if (child.status !== EXIT.ok || !verdict.allowed || verdict.reasons.length !== 0) {
    const details = verdict.reasons.map(({ detail }) => detail);
    throw new Error(['Export rights refused the game', ...details].join('\n'));
  }
  return verdict;
}

export async function checkExportProfile(ctx: GmContext, cwd: string, profile: Profile): Promise<void> {
  const name = 'check portable';
  const child = await runExportCheck(ctx, name, { profile }, cwd);
  const verdict = report(portableResult, child.output, name);
  if (!verdict.profiles.includes(profile)) throw new Error(`The ${name} report omitted the ${profile} profile`);
  const errors = verdict.findings.filter(({ severity }) => severity === 'error');
  if (child.status !== EXIT.ok || !verdict.ok || errors.length > 0) {
    const details = errors.map(({ file, line, message }) => `${file}${line ? `:${line}` : ''}: ${message}`);
    throw new Error([`The game cannot export to ${profile}`, ...details].join('\n'));
  }
}

export async function buildExportAssets(ctx: GmContext, cwd: string, tier: string): Promise<void> {
  const child = await runExportCheck(
    { ...ctx, inventorySourceRoot: ctx.cwd },
    'build assets',
    { tier, out: 'public/a', 'no-cache': true, strict: true },
    cwd,
  );
  if (child.status !== EXIT.ok) {
    throw new Error([`The ${tier} asset build failed`, ...child.diagnostics, child.output].filter(Boolean).join('\n'));
  }
}
