import { currentBuild } from '../../app/app-version';
import { gameRootMode } from '../../app/screen';
import type { Pointed } from '../executor-thread/thread';
import { cropAround } from './point-capture';

// Point at it (#2490): what the owner tapped, named the way the UI library names it, so the Executor's ticket can say
// "GlassButton on /all" instead of "the thing at the bottom".

// Use the component's public name when its root class doesn't follow `ogm-glass-<name>` or shares another component's class.
const NAMED = new Map([
  ['ogm-glass-menu-item', 'GlassMenuItem'],
  ['ogm-glass-message', 'GlassChatMessage'],
  ['ogm-glass-composer', 'GlassComposerChrome'],
  ['ogm-glass-reset', 'GlassControlReset'],
  ['ogm-glass-banner', 'GlassActivityBanner'],
  ['ogm-glass-meter', 'GlassResourceMeter'],
  ['ogm-glass-resources', 'GlassResourceChip'],
  ['ogm-glass-scrim', 'GlassDialog'],
  ['ogm-dialog', 'GlassDialog'],
  ['ogm-choice-picture', 'GlassPictureChoice'],
  ['ogm-asset-flag', 'GlassAssetFlag'],
  ['ogm-slider-field', 'GlassSlider'],
  ['ogm-want-buttons', 'GlassWantButtons'],
  ['ogm-adjust-tile', 'GlassAdjustTile'],
  ['ogm-drill-tally', 'GlassDrillTally'],
  ['ogm-selection-dots', 'GlassSelectionDots'],
  ['qt', 'GlassBoardOption'],
  ['new-dots', 'GlassStepDots'],
  ['ogm-summary-row', 'GlassSummaryRow'],
  ['new-font-preview', 'GlassFontPreview'],
  ['new-font-tile', 'GlassFontTile'],
  ['ogm-dev-panel', 'GlassDevPanel'],
  ['ogm-dev-panel-actions', 'GlassDevPanelActions'],
  ['ogm-dev-control-group', 'GlassDevControlGroup'],
  ['ogm-dev-control', 'GlassDevControl'],
  ['ogm-dev-swatches', 'GlassDevSwatches'],
  ['ogm-dev-action', 'GlassDevAction'],
  ['ogm-editor-picks', 'GlassEditorPicks'],
  ['ogm-editor-pick', 'GlassEditorPick'],
  ['glass-asset-browser', 'GlassAssetBrowser'],
  ['catalogue-scope-tile', 'CatalogueScopeTile'],
  ['catalogue-audio-tile', 'AudioAssetTile'],
  ['catalogue-chip', 'CatalogueChip'],
  ['catalogue-licence', 'LicenceBadge'],
  ['catalogue-used', 'UsedInBadge'],
  ['catalogue-search', 'CatalogueSearch'],
  ['ogm-catalogue-detail', 'CatalogueDetail'],
  ['ogm-editor-picker', 'EditorPicker'],
  ['ogm-animation-preview', 'AnimationPreview'],
  ['ogm-audio-preview', 'AudioPreview'],
  ['ogm-map-preview', 'MapPreview'],
  ['ogm-model-preview', 'ModelPreview'],
  ['ogm-sheet-preview', 'SheetPreview'],
]);
const COMPONENT_PARTS = new Set([
  'ogm-glass-badge',
  'ogm-glass-chat-step-check',
  'ogm-glass-chat-step-dot',
  'ogm-glass-empty-icon',
]);
// One line without brackets: the note the API writes is a single bracketed line (executor-thread/routes.ts).
const clean = (text: string, max: number) =>
  text
    .replace(/[[\]\r\n]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max);

function glassName(element: Element): string | undefined {
  const classes = [...element.classList];
  if (classes.includes('ogm-glass-chat-sheet')) return 'GlassChatSheet';
  for (const name of classes) {
    const component = NAMED.get(name);
    if (component) return component;
  }
  if (classes.includes('catalogue-tile')) return 'AssetTile';
  const glass = classes.filter((name) => !COMPONENT_PARTS.has(name) && /^ogm-glass-[a-z-]+$/u.test(name));
  const match = glass.find((name) => name !== 'ogm-glass-pane' && name !== 'ogm-glass-row') ?? glass[0];
  if (!match) return undefined;
  if (match === 'ogm-glass-input') return element.tagName === 'TEXTAREA' ? 'GlassTextarea' : 'GlassInput';
  if (match === 'ogm-glass-row' && element.querySelector(':scope > .ogm-activity-content')) return 'GlassActivityRow';
  return (
    'Glass' +
    match
      .slice('ogm-glass-'.length)
      .split('-')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')
  );
}

/** The element the owner means: the nearest library component around the tap, else what was tapped. */
export function pointTarget(tapped: Element): { element: Element; component: string } {
  for (let node: Element | null = tapped; node && node !== document.body; node = node.parentElement) {
    const name = glassName(node);
    if (name === 'GlassSlider' && node.parentElement?.classList.contains('ogm-slider-field')) {
      return { element: node.parentElement, component: name };
    }
    if (name) return { element: node, component: name };
  }
  // Not a library component: its tag and first class still find it in the code.
  const first = (tapped.getAttribute('class') ?? '').split(/\s+/u).find(Boolean);
  return { element: tapped, component: clean(`${tapped.tagName.toLowerCase()}${first ? `.${first}` : ''}`, 80) };
}

export function pointLabel(element: Element): string | undefined {
  const text =
    element.getAttribute('aria-label') ||
    (element instanceof HTMLElement ? element.innerText : element.textContent) ||
    element.getAttribute('alt') ||
    element.getAttribute('title') ||
    '';
  return clean(text, 120) || undefined;
}

export function viewport(win: Window = window): string {
  const ratio = Math.round(win.devicePixelRatio * 100) / 100;
  return `${Math.round(win.innerWidth)}x${Math.round(win.innerHeight)}@${ratio}x`;
}

export function webBuild(): string {
  const build = (import.meta.env.VITE_WEB_BUILD_SHA as string | undefined) ?? currentBuild() ?? 'dev';
  return /^[\w.-]{1,64}$/u.test(build) ? build : 'dev';
}

const CAPTURE_TIMEOUT_MS = 10_000;

// A stalled image conversion must not keep the owner from commenting without a crop.
export async function boundedCapture(
  capture: (signal: AbortSignal) => Promise<Blob | undefined>,
  cancellation?: AbortSignal,
): Promise<Blob | undefined> {
  if (cancellation?.aborted) return undefined;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => controller.abort();
  const interrupted = new Promise<undefined>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });
  cancellation?.addEventListener('abort', cancel, { once: true });
  try {
    timer = setTimeout(cancel, CAPTURE_TIMEOUT_MS);
    return await Promise.race([capture(controller.signal), interrupted]);
  } finally {
    cancellation?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}

function pointRoute({ pathname, search }: Location): string {
  if (gameRootMode(pathname, search) !== 'edit') return clean(pathname, 300);
  const source = new URLSearchParams(search);
  const params = new URLSearchParams({ mode: 'edit' });
  for (const key of ['v', 'scene', 'build']) {
    const value = source.get(key);
    if (!value) continue;
    params.set(key, value);
    if (pathname.length + 1 + params.toString().length > 300) params.delete(key);
  }
  const query = `?${params}`;
  return `${clean(pathname, 300 - query.length)}${query}`;
}

export async function describePoint(
  element: Element,
  component: string,
  skip: Element | null,
  cancellation: AbortSignal,
): Promise<Pointed> {
  const label = pointLabel(element);
  const url = location.href;
  const route = pointRoute(location);
  const dimensions = viewport();
  const crop = await boundedCapture((signal) => cropAround(element, skip, signal), cancellation);
  return {
    component,
    ...(label ? { label } : {}),
    route,
    viewport: dimensions,
    build: webBuild(),
    ...(crop && viewport() === dimensions && location.href === url ? { crop } : {}),
  };
}
