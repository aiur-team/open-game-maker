import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { validateBytes, type ValidationReport } from 'gltf-validator';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';

const SEVERITY = ['error', 'warning', 'info', 'hint'] as const;

/** Run the Khronos glTF validator on one file, reading external buffers and images beside it. */
export async function validateModel(path: string): Promise<ValidationReport> {
  return validateBytes(new Uint8Array(await readFile(path)), {
    uri: path,
    writeTimestamp: false,
    maxIssues: 0,
    externalResourceFunction: async (uri) =>
      new Uint8Array(await readFile(resolve(dirname(path), decodeURIComponent(uri)))),
  });
}

export const command: GmCommand = {
  name: 'assets validate',
  summary: 'Khronos glTF validator on .glb/.gltf files; exits 1 on any error (--strict: on warnings too)',
  usage: '<model.glb...> [--strict]',
  example: 'assets validate out/hero.glb',
  flags: { strict: { type: 'boolean', default: false, help: 'fail on warnings as well as errors' } },
  async run(ctx, args, flags) {
    if (args.length === 0) throw new UsageError('no model given', 'gm assets validate <model.glb>');
    let failed = 0;
    for (const arg of args) {
      const path = resolve(ctx.cwd, arg);
      const report = await validateModel(path);
      const { numErrors, numWarnings, messages } = report.issues;
      const bad = numErrors > 0 || (flags.strict === true && numWarnings > 0);
      if (bad) failed += 1;
      if (ctx.json) {
        printJson(ctx, { path, ok: !bad, issues: report.issues, info: report.info });
        continue;
      }
      ctx.out(`${bad ? 'FAIL' : 'ok'}  ${arg}  ${numErrors} errors, ${numWarnings} warnings`);
      for (const message of messages.filter((m) => m.severity <= 1))
        ctx.out(`  ${SEVERITY[message.severity]} ${message.code} ${message.pointer ?? ''}: ${message.message}`);
    }
    ctx.emit('assets.validate', { files: args.length, failed });
    return failed > 0 ? EXIT.failed : EXIT.ok;
  },
};
