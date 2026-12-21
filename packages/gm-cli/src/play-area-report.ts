/** Convert a shell capture report into the game-check result and diagnostic lines. */
export function playAreaResult(code: number, reportOutput: string[], output: string[]) {
  if (code !== 0 && reportOutput.length === 0) return { ok: false, output };
  const report = JSON.parse(reportOutput.join('\n')) as {
    playArea: {
      viewport: string;
      screen?: string;
      ok: boolean;
      skipped?: boolean;
      inactive?: boolean;
      fill?: number;
      offset?: number;
      error?: string;
    }[];
    distortions: {
      element: string;
      file: string;
      natural: number;
      drawn: number;
      viewport: string;
      screen: string;
      error?: string;
    }[];
    pixelScales?: { viewport: string; screen: string; x: number; y: number; ok: boolean }[];
    pixelScaleUnchecked?: { viewport: string; screen: string; reason: string }[];
    hud?: { viewport: string; screen: string; problem: string }[];
  };
  const hud = report.hud ?? [];
  const pixelScales = report.pixelScales ?? [];
  return {
    ok:
      code === 0 &&
      report.playArea.every((item) => item.ok) &&
      report.distortions.length === 0 &&
      hud.length === 0 &&
      pixelScales.every((item) => item.ok),
    output: [
      ...output,
      ...report.playArea.map((item) =>
        item.skipped
          ? `play area: no active board at ${item.viewport} (${item.screen}): skipped`
          : item.error
            ? `play area: ${item.inactive && item.error.includes('not declared') ? 'not declared' : item.error} at ${item.viewport} (${item.screen}): fail`
            : `board fill ${item.fill!.toFixed(2)} at ${item.viewport} (${item.screen}), offset ${item.offset!.toFixed(2)}: ${item.ok ? 'pass' : 'fail'}`,
      ),
      ...report.distortions.map(
        (item) =>
          `image distortion: ${item.element} ${item.file} ${item.error ?? `natural ${item.natural.toFixed(3)} drawn ${item.drawn.toFixed(3)}`} at ${item.viewport} (${item.screen}): fail`,
      ),
      ...(report.pixelScaleUnchecked ?? []).map(
        (item) => `pixel scale: ${item.reason} at ${item.viewport} (${item.screen}): unchecked`,
      ),
      ...pixelScales.map(
        (item) =>
          `pixel scale: ${item.x.toFixed(3)} × ${item.y.toFixed(3)} at ${item.viewport} (${item.screen}): ${item.ok ? 'pass' : 'fail'}`,
      ),
      ...hud.map((item) => `hud: ${item.problem} at ${item.viewport} (${item.screen}): fail`),
    ],
  };
}
