import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { designFile } from './parity-design.js';
import { ignoredDesignResponse } from './parity-design-blobs.js';
import type { DesignOptions } from './parity-page.js';

type Step = { click?: string; in?: string; type?: string; show?: string; scroll?: string; to?: number };
/** How to reach one page of a design in `prototypes/ui/`: its address, its settings and the steps to its state. */
export type DesignPage = { at: string; bodyClass?: string; steps: Step[] };

type Design = {
  code: string[];
  bodyClass?: string;
  pages: { name: string; at?: string; code?: string; props?: object; steps?: Step[] }[];
};
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>['newPage']>>;

const fileOf = (root: string, path: string) =>
  designFile(root, `/${path.split('/').map(encodeURIComponent).join('/')}`);

/** The file to open for a source, and the page in it when the source is a design of `prototypes/ui/`. */
export function designSource(root: string, source: string, name?: string): { file: string; state?: DesignPage } {
  const file = fileOf(root, source);
  if (posix.basename(source) !== 'design.json') return { file };
  const design = JSON.parse(readFileSync(file, 'utf8')) as Design;
  const page = design.pages.find((one) => one.name === name);
  if (!page) throw new Error(`the design has no page ${name ?? '(give its name)'}`);
  if (page.props) throw new Error(`the page ${page.name} has props, which this check cannot set`);
  return {
    file: fileOf(root, posix.join(posix.dirname(source), page.code ?? design.code[0]!)),
    state: { at: page.at ?? '', bodyClass: design.bodyClass, steps: page.steps ?? [] },
  };
}

/** The same steps `scripts/design/ui-home.mjs` takes for the design's own stills. */
export async function reachPage(page: Page, state: DesignOptions['state']): Promise<string[]> {
  if (!state) return [];
  if (state.bodyClass) await page.evaluate((name) => document.body.classList.add(name), state.bodyClass);
  for (const step of state.steps) {
    if (step.click) await page.locator(step.click).first().click();
    if (step.type) await page.locator(step.in!).first().fill(step.type);
    if (step.show)
      await page
        .locator(step.show)
        .first()
        .evaluate((element) => element.scrollIntoView({ block: 'end' }));
    if (step.scroll)
      await page
        .locator(step.scroll)
        .first()
        .evaluate((element, to) => void (element.scrollTop = to), step.to ?? 0);
  }
  /* A pointer left on a button shows its hover. */
  if (state.steps.length) await page.mouse.move(0, 0);
  return page.evaluate(shownAbsentImages, absentImages.get(page) ?? []);
}

/**
 * One file holds every page of a prototype, so it also asks for the pictures of the pages that are not shown. A picture
 * the server does not have counts only when something on the shown page still uses it, as an image or in its style.
 */
function shownAbsentImages(addresses: readonly string[]): string[] {
  if (!addresses.length) return [];
  const used = [...document.querySelectorAll('*')]
    .filter((element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .flatMap((element) => {
      const style = [undefined, '::before', '::after'].flatMap((pseudo) => {
        const { backgroundImage, maskImage, borderImageSource, listStyleImage, content } = getComputedStyle(
          element,
          pseudo,
        );
        return [backgroundImage, maskImage, borderImageSource, listStyleImage, content];
      });
      if (element instanceof HTMLImageElement) style.push(element.currentSrc || element.src);
      if (element instanceof SVGImageElement) style.push(new URL(element.href.baseVal, document.baseURI).href);
      return style.filter((value) => /^(https?:|.*url\()/.test(value));
    });
  return addresses
    .filter((address) => used.some((value) => value === address || value.includes(`"${address}"`)))
    .map((address) => `design resource returned HTTP 404: ${new URL(address).pathname.slice(0, 160)}`);
}

/** The pictures each page of a prototype asked for that the server does not have. */
const absentImages = new WeakMap<Page, string[]>();

/** A response that is no design asset, or a missing picture, which `reachPage` judges once its page shows. */
export function ignoredResponse(
  response: Awaited<ReturnType<Page['waitForResponse']>>,
  resource: URL,
  design: string,
  { state, fontStylesheet }: DesignOptions,
): boolean {
  if (ignoredDesignResponse(resource, response.status(), design, fontStylesheet)) return true;
  if (!state || response.status() !== 404 || response.request().resourceType() !== 'image') return false;
  const page = response.frame().page();
  absentImages.set(page, [...(absentImages.get(page) ?? []), resource.href]);
  return true;
}
