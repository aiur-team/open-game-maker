export type DesignOptions = {
  fontStylesheet?: string;
  parts?: Record<string, string>;
  /** The page to show of an artboard that draws several side by side. */
  page?: string;
  strictResources?: boolean;
  requiredFonts?: string[];
};

/** Runs in the page: scroll to the one page to show. */
export function showPage(selector?: string): void {
  if (!selector) return;
  const page = document.querySelector(selector);
  if (!page) throw new Error(`the board has no page ${selector}`);
  const { left, top } = page.getBoundingClientRect();
  scrollBy({ left, top, behavior: 'instant' });
}
