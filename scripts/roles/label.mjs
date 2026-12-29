#!/usr/bin/env node
/**
 * `gm skills label` without an install, for .github/workflows/ticket-roles.yml.
 *
 *   node scripts/roles/label.mjs --ticket <number> [--removed <label>] [--apply]
 *   node scripts/roles/label.mjs --sweep [--apply]
 */
import process from 'node:process';
import { parseArgs } from 'node:util';

import { gh, labelTickets, readCapabilities, readLabelAliases, readRoles } from './core.mjs';

const { values } = parseArgs({
  options: {
    ticket: { type: 'string' },
    removed: { type: 'string' },
    sweep: { type: 'boolean', default: false },
    apply: { type: 'boolean', default: false },
  },
});
const ticket = values.ticket === undefined ? undefined : Number(values.ticket);
if ((ticket === undefined) !== values.sweep || (ticket !== undefined && !(Number.isSafeInteger(ticket) && ticket > 0)))
  throw new Error('takes --ticket <number> or --sweep');
await labelTickets({
  gh: gh(60_000),
  roles: readRoles(),
  kinds: readCapabilities(),
  old: readLabelAliases(),
  ticket,
  removed: values.removed,
  apply: values.apply,
  out: (line) => process.stdout.write(`${line}\n`),
});
