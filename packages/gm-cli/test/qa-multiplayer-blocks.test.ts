import { expect, it } from 'vitest';

it('chooses a vertical line piece to clear two rows on the real Blocks board shape', async () => {
  const path = new URL('../../../skills/gm-qa/journeys/two-accounts/blocks-bot.mjs', import.meta.url).href;
  const { blocksTarget, shape } = (await import(path)) as {
    blocksTarget(board: unknown): { orientation: number; x: number } | null;
    shape(id: number, orientation: number): number[][];
  };
  const empty = '0'.repeat(180);
  const bottom = '1111011111';
  const target = blocksTarget({
    cols: 10,
    rows: 20,
    cells: `${empty}${bottom}${bottom}`,
    engine: { piece: { id: 1, orientation: 0, x: 3, y: -1 } },
  });
  expect(target).not.toBeNull();
  const columns = shape(1, target!.orientation).map(([x]) => x! + target!.x);
  expect(columns).toEqual([4, 4, 4, 4]);
  expect(blocksTarget({ cols: 10, rows: 20, cells: 'bad', engine: {} })).toBeNull();
});
