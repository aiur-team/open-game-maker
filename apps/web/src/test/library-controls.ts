/* Core #2423: a migrated screen builds every control from the UI library (components/glass). */
const LIBRARY = [
  '.ogm-glass-button',
  '.ogm-glass-orb',
  '.ogm-glass-row',
  '.ogm-glass-menu-item',
  '.ogm-glass-segmented > button',
  '.ogm-glass-switch',
  '.ogm-glass-option',
  '.ogm-glass-choice',
  '.ogm-glass-resources',
  '.ogm-glass-banner',
  '.ogm-glass-input',
  '.ogm-glass-checkbox > input',
  '.ogm-glass-select > select',
  '.ogm-glass-slider',
  '.ogm-glass-progress',
  '.catalogue-chip',
  '.catalogue-tile',
  '.catalogue-search input',
  '.catalogue-search button',
].join(', ');

/** The buttons, fields and progress bars under `root` that are not library components, less the `allowed` ones. */
export function rawControls(root: ParentNode = document.body, allowed: readonly string[] = []): Element[] {
  return [...root.querySelectorAll('button, input, textarea, select, [role="progressbar"]')].filter(
    (element) => !element.matches(LIBRARY) && !allowed.some((selector) => element.matches(selector)),
  );
}
