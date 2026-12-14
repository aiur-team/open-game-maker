import { parseArgs } from 'node:util';

import { UsageError, type FlagSpec } from './command.js';

export const SHARED_FLAGS: FlagSpec = {
  json: { type: 'boolean', default: false, help: 'one JSON object per line' },
  limit: { type: 'number', default: 10, help: 'at most N rows' },
  fields: { type: 'string', help: 'with --json, keep only these top-level keys (a,b)' },
  help: { type: 'boolean', default: false, help: 'show help for this command' },
};

export function parseFlags(
  name: string,
  spec: FlagSpec,
  argv: string[],
): { args: string[]; flags: Record<string, unknown> } {
  const all = { ...SHARED_FLAGS, ...spec };
  const options = Object.fromEntries(
    Object.entries(all).map(
      ([flag, def]) =>
        [
          flag,
          {
            type: def.type === 'boolean' ? 'boolean' : 'string',
            multiple: def.multiple === true,
            ...(def.short ? { short: def.short } : {}),
          },
        ] as const,
    ),
  );
  /* `--no-<flag>` turns a boolean off; parseArgs' allowNegative would also swallow declared flags such as --no-cache. */
  const negatable = Object.keys(all).filter((flag) => all[flag]!.type === 'boolean' && !(`no-${flag}` in all));
  for (const flag of negatable) options[`no-${flag}`] = { type: 'boolean', multiple: false };
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (error) {
    const cause = (error instanceof Error ? error.message : String(error)).split('\n')[0].replace(/\.$/, '');
    throw new UsageError(cause, `gm help ${name}`);
  }
  const flags: Record<string, unknown> = {};
  for (const [flag, def] of Object.entries(all)) {
    const raw = parsed.values[flag];
    if (raw === undefined) {
      if (def.default !== undefined) flags[flag] = def.default;
      continue;
    }
    if (def.type === 'number') {
      const values = Array.isArray(raw) ? raw : [raw];
      const numbers = values.map(Number);
      if (numbers.some((value) => !Number.isInteger(value) || value < 0))
        throw new UsageError(`--${flag} needs a whole number`, `gm help ${name}`);
      flags[flag] = def.multiple ? numbers : numbers[0];
    } else flags[flag] = raw;
  }
  for (const flag of negatable) if (parsed.values[`no-${flag}`] === true) flags[flag] = false;
  return { args: parsed.positionals, flags };
}
