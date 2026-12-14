import type { Grid } from './grid.js';
import type { Cell, Finding } from './model.js';

/** Dressing below this many placements is too small a sample to judge variety. */
export const VARIETY_MIN_PLACEMENTS = 20;
/** No single asset may be more than this share of a scene's dressing (2026-11-29 SmallScaleInt variety audit). */
export const VARIETY_MAX_SHARE = 0.2;
/** Distinct dressing assets a scene of that size should draw from. */
export const VARIETY_MIN_KINDS = 8;

/**
 * Advisory variety check on a scene's own dressing (props and unrecognised pieces, not ground, structures or a
 * surround). The audit found one grass tile placed 729 times and one tree 155 times in a single surround, and every
 * scene drawing from one pack; Kevin had "never seen most of the assets" (core #1665). Medium, so it shows in the
 * report and the review's known limitations without failing a scene on its own.
 */
export function variety(grid: Grid): Finding[] {
  const byAsset = new Map<string, Cell[]>();
  for (const piece of grid.scene.pieces) {
    if (piece.under || (piece.role !== 'prop' && piece.role !== 'unknown')) continue;
    if (!byAsset.has(piece.asset)) byAsset.set(piece.asset, []);
    byAsset.get(piece.asset)!.push({ x: piece.x, y: piece.y });
  }
  const total = [...byAsset.values()].reduce((sum, cells) => sum + cells.length, 0);
  if (total < VARIETY_MIN_PLACEMENTS) return [];
  const findings: Finding[] = [];
  for (const [asset, cells] of [...byAsset].sort((a, b) => b[1].length - a[1].length)) {
    const share = cells.length / total;
    if (share <= VARIETY_MAX_SHARE) break;
    findings.push({
      check: 'variety',
      id: 'variety/one-asset-dominates',
      severity: 'medium',
      message:
        `${asset} is ${Math.round(share * 100)}% of the scene's ${total} dressing placements (at most ` +
        `${VARIETY_MAX_SHARE * 100}%): draw other kinds from the whole set and use the other facings (gm-assets)`,
      cells,
      objects: [asset],
    });
  }
  if (byAsset.size < VARIETY_MIN_KINDS) {
    findings.push({
      check: 'variety',
      id: 'variety/few-kinds',
      severity: 'medium',
      message:
        `${total} dressing placements use only ${byAsset.size} distinct assets (want at least ${VARIETY_MIN_KINDS}): ` +
        'search each category across the set before reusing a kit (gm-assets)',
      cells: [],
      objects: [...byAsset.keys()],
    });
  }
  return findings;
}
