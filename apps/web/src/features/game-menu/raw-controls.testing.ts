/*
 * Test helper for core #2423: the controls in a subtree that are not built from the UI library (components/glass).
 * A library control carries its component class; the inner buttons of GlassSegmented, GlassSelect and GlassCheckbox
 * belong to that component.
 */
const LIBRARY_CLASS = /\bogm-glass-(button|orb|row|switch|input|slider)\b/u;

export function rawControls(root: ParentNode, allow: readonly string[] = []): string[] {
  return [
    ...root.querySelectorAll<HTMLElement>('button, input, select, textarea, [role="switch"], [role="progressbar"]'),
  ]
    .filter(
      (element) =>
        !LIBRARY_CLASS.test(element.className) &&
        !element.closest('.ogm-glass-segmented, .ogm-glass-select, .ogm-glass-checkbox') &&
        !allow.some((selector) => element.matches(selector)),
    )
    .map((element) => element.outerHTML.slice(0, 120));
}
