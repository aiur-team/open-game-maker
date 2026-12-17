import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';
import { boardSource, missingClasses } from '../../look/board-port.js';

export const command: GmCommand = {
  name: 'design port',
  summary:
    "print the board source a UI port copies (CSS, markup, stylesheets, classes); --check fails a port missing the board's classes",
  usage: '<board.dc.html> [--check <file>...]',
  example:
    'design port docs/design/ux-canvas/project/EditorUiLibrary.dc.html --check apps/web/src/features/editor/UiLibraryPanel.tsx',
  flags: {
    check: { type: 'string', multiple: true, help: 'ported implementation files that must carry every board class' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide one board path', 'gm help design port');
    const root = workspaceRoot(ctx.cwd);
    let source;
    try {
      source = boardSource(root, relative(root, resolve(ctx.cwd, args[0]!)));
    } catch (error) {
      throw new CommandError(error instanceof Error ? error.message : String(error));
    }
    const checks = ((flags.check as string[] | undefined) ?? []).map((file) => resolve(ctx.cwd, file));
    const missing = checks.length
      ? missingClasses(
          source,
          checks.map((path) => ({ path, text: readFileSync(path, 'utf8') })),
        )
      : [];
    if (ctx.json) ctx.out(JSON.stringify({ ...source, ...(checks.length ? { missing } : {}) }));
    else {
      ctx.out(`board ${source.board}`);
      if (source.style) ctx.out(`  css     ${source.board}:${source.style.from}-${source.style.to}`);
      if (source.markup) ctx.out(`  markup  ${source.board}:${source.markup.from}-${source.markup.to}`);
      for (const sheet of source.stylesheets) ctx.out(`  sheet   ${sheet}`);
      for (const file of source.imports) ctx.out(`  import  ${file}`);
      ctx.out(`  classes ${source.classes.join(' ')}`);
      ctx.out('Copy these: same markup structure, class names and tokens; cite the lines in the PR.');
      if (checks.length)
        (missing.length ? ctx.err : ctx.out)(
          missing.length ? `port check FAIL: board classes missing: ${missing.join(' ')}` : 'port check: pass',
        );
    }
    return missing.length ? EXIT.failed : EXIT.ok;
  },
};
