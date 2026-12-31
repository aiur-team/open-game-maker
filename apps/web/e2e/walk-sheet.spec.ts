import { expect, test, type Page } from '@playwright/test';

import { installPad } from './support/test-pad';
import { walkSheet } from './support/walk-sheet';

/* The walk of #4961 on small pages with one fault each, on the app's own controller reader. */

test.skip(({ isMobile }) => isMobile, 'the walk is the same at every size');

async function walk(page: Page, html: string, script?: () => void) {
  await installPad(page);
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto('/signin?test');
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  await page.evaluate((markup) => {
    document.body.insertAdjacentHTML('beforeend', markup);
    document.querySelector<HTMLElement>('#sheet button')!.focus();
  }, `<div id="sheet" style="position: fixed; inset: 0; background: #222; z-index: 9999">${html}</div>`);
  if (script) await page.evaluate(script);
  return walkSheet(page, page.locator('#sheet'));
}

const trapTab = () => {
  const sheet = document.querySelector<HTMLElement>('#sheet')!;
  sheet.setAttribute('aria-modal', 'true');
  sheet.addEventListener('keydown', (event) => {
    const all = [...sheet.querySelectorAll<HTMLElement>('button, input')].filter(
      (control) => control.tabIndex >= 0 && !control.matches(':disabled, [hidden]'),
    );
    const next = event.shiftKey ? all.at(-1)! : all[0]!;
    if (event.key !== 'Tab' || document.activeElement !== (event.shiftKey ? all[0] : all.at(-1))) return;
    event.preventDefault();
    next.focus();
  });
};
const column =
  '<button>Close</button><br><button>Play</button><br><input type="range" aria-label="Music"><br><button>Mute</button>';

test('finds nothing wrong with a sheet that works', async ({ page }) => {
  expect(await walk(page, `${column}<button disabled>Later</button><button hidden>Gone</button>`, trapTab)).toEqual([]);
});

test('names the page behind that Tab and the d-pad get to', async ({ page }) => {
  const faults = await walk(page, column);
  expect(faults).toContainEqual(expect.stringMatching(/^Tab leaves the sheet from button "Mute" to /u));
  expect(faults).toContainEqual(expect.stringMatching(/^Shift\+Tab leaves the sheet from button "Close" to /u));
  expect(faults).toContainEqual(expect.stringMatching(/^d-pad \w+ leaves the sheet from /u));
});

test('names a control that is passed over', async ({ page }) => {
  const faults = await walk(page, `${column}<br><button tabindex="-1">Forgotten</button>`, trapTab);
  expect(faults).toEqual(['Tab', 'Shift+Tab', 'd-pad'].map((how) => `${how} never reaches button "Forgotten"`));
});

test('names a control that keeps the focus', async ({ page }) => {
  const faults = await walk(page, column, () => {
    document.querySelector('#sheet')!.setAttribute('aria-modal', 'true');
    const keeps = document.querySelectorAll('#sheet button')[1]!;
    keeps.addEventListener('keydown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
  });
  expect(faults).toContain(`Tab can't leave button "Play"`);
  expect(faults).toContain(`d-pad can't leave button "Play"`);
});
