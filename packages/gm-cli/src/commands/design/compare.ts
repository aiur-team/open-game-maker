import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { compareBoard, compareSheet, sheetPanels } from '../../look/board-compare.js';
import { image } from '../../look/score.js';

const LABEL = {
  missing: 'missing in build',
  extra: 'extra in build',
  changed: 'differs',
  background: 'background only',
} as const;

export const command: GmCommand = {
  name: 'design compare',
  summary:
    'strict full-screen board vs build check: every 32px tile must match, and the difference list must name what differs',
  usage: '(--sheet <board|build|diff.png> | --board <png> --build <png>) --differences <file> --out <dir>',
  example: 'design compare --board board-390.png --build build-390.png --differences seen.txt --out /tmp/cmp',
  flags: {
    sheet: { type: 'string', help: 'a board | build | diff sheet of three equal panels' },
    gutter: { type: 'number', default: 20, help: 'pixels between the sheet panels' },
    board: { type: 'string', help: 'the board render at the build viewport, shell included' },
    build: { type: 'string', help: 'the build capture at the same viewport and state' },
    differences: {
      type: 'string',
      help: 'every visible difference you see in the heat map, one per line; "none" passes only when no tile differs',
    },
    out: { type: 'string', help: 'directory for compare.json and compare-sheet.png' },
  },
  async run(ctx, args, flags) {
    const sheet = typeof flags.sheet === 'string' ? resolve(ctx.cwd, flags.sheet) : undefined;
    const board = typeof flags.board === 'string' ? resolve(ctx.cwd, flags.board) : undefined;
    const build = typeof flags.build === 'string' ? resolve(ctx.cwd, flags.build) : undefined;
    if (args.length || typeof flags.out !== 'string' || (sheet ? board || build : !(board && build)))
      throw new UsageError('give --sheet, or --board and --build, plus --out', 'gm help design compare');
    const gutter = Number(flags.gutter ?? 20);
    let pair;
    try {
      pair = sheet ? await sheetPanels(sheet, gutter) : await Promise.all([image(board!), image(build!)]);
    } catch (error) {
      throw new CommandError(error instanceof Error ? error.message : String(error));
    }
    const listPath = typeof flags.differences === 'string' ? resolve(ctx.cwd, flags.differences) : undefined;
    const differences =
      listPath && existsSync(listPath)
        ? readFileSync(listPath, 'utf8')
            .split('\n')
            .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
            .filter(Boolean)
        : undefined;
    const report = compareBoard(pair[0], pair[1], differences);
    const out = resolve(ctx.cwd, flags.out);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'compare.json'), `${JSON.stringify(report, null, 2)}\n`);
    if (!report.errors.some((e) => e.startsWith('board is')))
      writeFileSync(join(out, 'compare-sheet.png'), await compareSheet(pair[0], pair[1], report, gutter));
    if (ctx.json) ctx.out(JSON.stringify(report));
    else {
      const head = `design compare: ${report.pass ? 'pass' : 'FAIL'} ${report.width}x${report.height}, ${report.failing.length}/${report.tiles} tiles differ (frame ssim ${report.frame.ssim.toFixed(3)}, colour ${report.frame.meanColour.toFixed(1)})`;
      (report.pass ? ctx.out : ctx.err)(head);
      const k = report.kinds;
      if (report.failing.length)
        ctx.err(
          `  tiles: ${k.missing} missing in build, ${k.extra} extra in build, ${k.changed} changed, ${k.background} background only`,
        );
      for (const r of report.regions.slice(0, 12))
        ctx.err(`  ${LABEL[r.kind]}: ${r.where} x${r.x} y${r.y} w${r.w} h${r.h} (${r.tiles} tiles)`);
      for (const e of report.errors) ctx.err(`  ${e}`);
    }
    return report.pass ? EXIT.ok : EXIT.failed;
  },
};
