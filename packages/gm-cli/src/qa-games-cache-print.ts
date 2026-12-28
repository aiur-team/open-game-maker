import { EXIT, type GmContext } from './command.js';
import { printJson } from './context.js';
import type { AfterPublishReport, GamesCacheReport } from './qa-games-cache.js';

/** Print a `gm qa games-cache` report and return its exit code. */
export function printGamesCacheReport(ctx: GmContext, report: GamesCacheReport | AfterPublishReport): number {
  if ('totalBytesTransferred' in report) {
    if (ctx.json) printJson(ctx, report);
    else {
      ctx.out(`publish cache: ${report.game} ${report.previousBuildId} -> ${report.buildId}`);
      ctx.out(`game files transferred: ${report.totalBytesTransferred} bytes`);
      for (const file of report.changedFiles) ctx.out(`changed: ${file.path} (${file.bytes} bytes)`);
      for (const file of report.unexpectedChanges)
        ctx.out(`unexpected changed URL: ${file.path} (${file.bytes} bytes)`);
      for (const file of report.unexpectedTransfers) ctx.out(`unexpected transfer: ${file.path} ${file.bytes} bytes`);
    }
    return report.ok ? EXIT.ok : EXIT.failed;
  }
  if (ctx.json) printJson(ctx, report);
  else {
    ctx.out(`second load: ${report.game} at ${report.viewport.width}x${report.viewport.height}`);
    for (const [name, image] of [
      ['logo', report.logo],
      ['thumbnail', report.thumbnail],
    ] as const)
      ctx.out(
        `${name}: ${image ? `HTTP ${image.status ?? 'unknown'}, ${image.transferSize} bytes transferred, ${image.duration.toFixed(1)} ms, Cache-Control ${image.cacheControl ?? 'unavailable'}, ${image.cache}` : 'not found'}`,
      );
    ctx.out(
      `games-list API: ${report.gamesListApi ? `${report.gamesListApi.duration.toFixed(1)} ms (HTTP ${report.gamesListApi.status ?? 'unknown'})` : 'not found'}`,
    );
    for (const art of report.listArt?.notKept ?? []) ctx.out(`list art without an address of its own: ${art}`);
    for (const { file, bytes } of report.listArt?.again ?? [])
      ctx.out(`list picture downloaded again: ${file} ${bytes} bytes`);
    const load = report.gameLoad;
    ctx.out(
      load
        ? `game load: first ${load.firstBytes} bytes, second ${load.secondBytes} bytes (${(load.ratio * 100).toFixed(1)}%, limit 5%)`
        : 'game load: not measured',
    );
    if (load)
      ctx.out(
        `app API JSON (not counted): first ${load.appApiBytes.first} bytes, second ${load.appApiBytes.second} bytes`,
      );
    for (const file of load?.repeated ?? []) ctx.out(`downloaded again: ${file.url} ${file.bytes} bytes`);
  }
  return report.ok ? EXIT.ok : EXIT.failed;
}
