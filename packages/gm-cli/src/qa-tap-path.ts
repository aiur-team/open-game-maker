/** Tap a title path step in the game frame, using normalized canvas coordinates when supplied. */
import { hostControl } from '@ogm/gm-verify';
type Page = Awaited<ReturnType<Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>['newPage']>>;
type GameFrame = ReturnType<Page['frameLocator']>;

export async function tapGameStep(page: Page, game: GameFrame, text: string, timeout: number): Promise<void> {
  const host = hostControl(page, text);
  if (host) {
    await host.tap({ timeout });
    return;
  }
  if (text.startsWith('type:')) {
    // A phone's text field, or the canvas that takes a keyboard's keys.
    const field = game.locator('input, textarea').filter({ visible: true }).first();
    const target = (await field.count()) ? field : game.locator('canvas').filter({ visible: true }).first();
    await target.pressSequentially(text.slice('type:'.length), { timeout });
    return;
  }
  if (!text.startsWith('@')) {
    await game.getByText(text, { exact: true }).filter({ visible: true }).first().tap({ timeout });
    return;
  }
  const coordinates = /^@(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?)$/u.exec(text);
  if (!coordinates) throw new Error('invalid normalized canvas tap coordinates');
  const canvas = game.locator('canvas').filter({ visible: true }).first();
  const box = await canvas.boundingBox({ timeout });
  if (!box) throw new Error('game canvas is not visible for tap');
  await canvas.tap({
    position: {
      x: Math.min(box.width - 0.01, box.width * Number(coordinates[1])),
      y: Math.min(box.height - 0.01, box.height * Number(coordinates[2])),
    },
    timeout,
  });
}
