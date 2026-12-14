import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { checkLayout, type LayoutDoc } from '../../maps/check-layout.js';

export const command: GmCommand = {
  name: 'maps check',
  summary:
    'check a layout record before art: reachability, soft-locks, keys behind their own lock (errors); loops, dead ends, landmarks, pacing (warnings)',
  usage: '<design/layouts/<scene>.layout.json> [--json]',
  example: 'maps check design/layouts/camp.layout.json --json',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1)
      throw new UsageError('give one layout file', 'gm maps check design/layouts/<scene>.layout.json');
    const path = resolve(ctx.cwd, args[0]!);
    let doc: LayoutDoc;
    try {
      doc = JSON.parse(readFileSync(path, 'utf8')) as LayoutDoc;
    } catch (error) {
      throw new CommandError(`cannot read layout ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
      throw new CommandError(`layout ${path} is not a JSON object with spawn, goal and rooms`);
    }
    const report = checkLayout(doc);
    if (ctx.json) printJson(ctx, report);
    else {
      for (const line of report.errors) ctx.out(`ERROR ${line}`);
      for (const line of report.warnings) ctx.out(`WARN  ${line}`);
      const metrics = report.metrics;
      if ('rooms' in metrics) {
        ctx.out(
          `rooms=${metrics.rooms} loops=${metrics.loops} dead_ends=${metrics.dead_ends.length} ` +
            `critical=${metrics.critical_path.join('->')} share=${metrics.critical_share}`,
        );
      }
    }
    ctx.emit('maps.check', { path, errors: report.errors.length, warnings: report.warnings.length });
    return report.errors.length > 0 ? EXIT.failed : EXIT.ok;
  },
};
