import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ENERGY_BINDING_SOURCE_PREFIX, energyLevelFromUsedPercent, JobBundle, type EnergyView } from '@ogm/contracts';

import { CommandError, EXIT, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { workspaceRoot } from '../../outbox.js';

function readEnergy(cwd: string, bundlePath?: string): EnergyView {
  const file = bundlePath ? resolve(cwd, bundlePath) : join(workspaceRoot(cwd), '.gm', 'context', 'bundle.json');
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new CommandError('cannot read the job bundle: treat Energy as unknown');
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new CommandError('invalid job bundle: treat Energy as unknown');
  }
  const parsed = JobBundle.safeParse(value);
  if (!parsed.success) throw new CommandError('invalid job bundle: treat Energy as unknown');
  if (!parsed.data.energy) throw new CommandError('this job bundle carries no Energy: treat Energy as unknown');
  return parsed.data.energy;
}

const percent = (value: number | null) => (value === null ? 'unknown' : `${value}% used`);

export const command: GmCommand = {
  name: 'energy',
  summary: "show the instance's Energy and the creator's preference for this job",
  example: 'energy --json',
  flags: { bundle: { type: 'string', help: 'read a job bundle from this path instead of the current workspace' } },
  async run(ctx, _args, flags) {
    const energy = readEnergy(ctx.cwd, typeof flags.bundle === 'string' ? flags.bundle : undefined);
    const isBinding = (source: EnergyView['sources'][number]) =>
      source.label === 'Energy binding' && source.id.startsWith(ENERGY_BINDING_SOURCE_PREFIX);
    const markers = energy.sources.filter(isBinding);
    const marker = markers.length === 1 ? markers[0] : undefined;
    const id = marker?.id.slice(ENERGY_BINDING_SOURCE_PREFIX.length);
    const binding = id && marker ? { id, resetsAt: marker.resetsAt } : null;
    const sources = energy.sources.filter((source) => !isBinding(source));
    if (ctx.json) {
      printJson(ctx, {
        ...energy,
        binding,
        sources,
        services: energy.services.map((service) => ({
          ...service,
          level: energyLevelFromUsedPercent(service.usedPercent),
        })),
      });
      return EXIT.ok;
    }
    ctx.out(`energy ${energy.level}, preference ${energy.preference}`);
    for (const { window, usedPercent, resetsAt } of energy.windows) {
      ctx.out(`${window}  ${percent(usedPercent)}  resets ${resetsAt}`);
    }
    for (const { service, usedPercent } of energy.services) ctx.out(`${service}  ${percent(usedPercent)}`);
    // Provider readings: a stale one is unknown, with the time it was last measured.
    for (const { label, usedPercent, resetsAt, basis, observedAt, stale } of sources) {
      const reset = resetsAt === null ? '' : `  resets ${resetsAt}`;
      const age = stale && observedAt !== null ? `  stale since ${observedAt}` : '';
      ctx.out(`${label}  ${percent(usedPercent)}${reset}  ${basis}${age}`);
    }
    return EXIT.ok;
  },
};
