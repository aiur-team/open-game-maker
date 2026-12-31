import { moves, type Point } from './qa-editor-drag.js';
import { NotCovered, press, PRESS_MS, SAVE_MS, until, type EditorRun } from './qa-editor-run.js';

/** Opens the properties of the thing at a spot with the Edit tool. */
export async function openProperties({ page }: EditorRun, spot: Point): Promise<void> {
  const tool = page.locator('.tools').getByRole('button', { name: 'Edit', exact: true });
  if (!(await tool.isVisible())) throw new NotCovered('this version of the editor has no Edit tool');
  await press(tool);
  await page.mouse.click(spot.x, spot.y);
  /* On desktop the properties are a part of the panel, under the cards. */
  const sheet = page.locator('.ev[data-shows="properties"], [data-editor-nav="right"] .sect').first();
  await until('pressing it with the Edit tool opened no properties', PRESS_MS, () => sheet.isVisible());
}

/** Locks the thing at a spot, tries to drag it away, and unlocks it. */
export async function lockPlaced(run: EditorRun, spot: Point, where: () => Promise<string>): Promise<void> {
  const button = (name: string) => run.panel.getByRole('button', { name, exact: true });
  await openProperties(run, spot);
  if (!(await button('Lock').isVisible())) throw new NotCovered('its properties have no lock');
  await press(button('Lock'));
  await until('Lock did not lock it', SAVE_MS, () => button('Unlock').isVisible());
  const canDelete = await button('Delete').isEnabled();
  const moved = await moves(run, spot, where);
  /* A tap with the Select tool can close them. */
  await openProperties(run, spot);
  await press(button('Unlock'));
  await until('Unlock did not unlock it', SAVE_MS, () => button('Lock').isVisible());
  if (canDelete) throw new Error('Delete can be pressed while it is locked');
  if (moved) throw new Error('it was dragged away while it was locked');
}
