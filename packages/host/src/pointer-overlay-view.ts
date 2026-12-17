import type { PointerControls } from '@ogm/contracts/input';

import type { CursorState, PointerPoint, PointerRect } from './pointer-cursor.js';

export function labelPointerSurface(surface: HTMLElement, pcActive: boolean): void {
  surface.setAttribute(
    'aria-description',
    pcActive
      ? 'Use W, A, S and D to walk, move the mouse to look, left-click to attack and right-click to block.'
      : 'Use arrow keys to move, Enter or Space to click, Q to right-click, F to toggle drag, and plus or minus to zoom.',
  );
}

const icons = {
  click:
    '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7H6V9a6 6 0 0 1 6-6z" fill="currentColor"/><path d="M6 10h12"/>',
  secondary:
    '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7h6V9a6 6 0 0 0-6-6z" fill="currentColor"/><path d="M6 10h12"/>',
  drag: '<path d="M8 11V6.5a1.5 1.5 0 0 1 3 0V10V5a1.5 1.5 0 0 1 3 0v5V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5A5.5 5.5 0 0 1 5 17.6L3.6 15a1.5 1.5 0 0 1 2.6-1.5L8 16z"/>',
  arrow: '<path d="M4 2.5v17.2l4.6-4.4 3 6.6 3.1-1.4-3-6.5h6.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  stick: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5" fill="currentColor"/>',
  shoulders: '<path d="M2 16c0-6 3-9 8-9h6v9zM38 16c0-6-3-9-8-9h-6v9z" fill="currentColor"/>',
  look: '<rect x="10" y="3" width="12" height="18" rx="6"/><path d="M16 3v6M6 12H1M3.5 9.5 1 12l2.5 2.5M26 12h5M28.5 9.5 31 12l-2.5 2.5"/>',
} as const;

function glyph(paths: string, size = 24, width = 24, height = size, label?: string): string {
  const access = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg viewBox="0 0 ${width} 24" width="${size}" height="${height}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${access}>${paths}</svg>`;
}

const face = (active: number) =>
  [
    [12, 4.6],
    [19.4, 12],
    [12, 19.4],
    [4.6, 12],
  ]
    .map(([x, y], index) => `<circle cx="${x}" cy="${y}" r="3.4"${index === active ? ' fill="currentColor"' : ''}/>`)
    .join('');

const styles = `
.ogm-pointer-controls { position:absolute; inset:0; pointer-events:none; color:white }
.ogm-pointer-surface { position:absolute; pointer-events:auto; touch-action:none; cursor:none; user-select:none }
.ogm-pointer-controls :focus-visible { outline:2px solid var(--ogm-role-focus, Highlight); outline-offset:3px }
.ogm-pointer-cursor { position:absolute; width:34px; height:34px; pointer-events:none; filter:drop-shadow(0 3px 6px color-mix(in srgb, CanvasText 55%, transparent)) }
.ogm-pointer-cursor::before { content:''; position:absolute; inset:-17px 17px 17px -17px; border-radius:50%; background:radial-gradient(closest-side,color-mix(in srgb,currentColor 40%,transparent),transparent) }
.ogm-pointer-cursor svg { position:absolute; left:-3px; top:-2px; fill:currentColor; stroke:var(--ogm-ink-dark, CanvasText); stroke-width:1.6 }
.ogm-pointer-controls[data-drag='true'] .ogm-pointer-cursor svg { left:-17px; top:-17px }
.ogm-pointer-box { position:absolute; box-sizing:border-box; border:2px dashed color-mix(in srgb,currentColor 85%,transparent); background:color-mix(in srgb,currentColor 10%,transparent); border-radius:4px }
.ogm-pointer-trail { position:absolute; width:120px; height:120px; overflow:visible; color:color-mix(in srgb,white 55%,transparent) }
.ogm-pointer-buttons { position:absolute; bottom:calc(40px + env(safe-area-inset-bottom,0px)); right:calc(24px + env(safe-area-inset-right,0px)); }
.ogm-pointer-controls[data-side='left'] .ogm-pointer-buttons { right:auto; left:calc(24px + env(safe-area-inset-left,0px)); transform:scaleX(-1) }
.ogm-pointer-controls[data-side='left'] .ogm-pointer-buttons svg { transform:scaleX(-1) }
.ogm-pointer-buttons button { position:absolute; bottom:0; right:0; min-width:44px; min-height:44px; touch-action:manipulation }
.ogm-pointer-buttons button[data-pointer-action='primary'] { width:84px; height:84px }
.ogm-pointer-buttons button[data-pointer-action='secondary'] { width:58px; height:58px; right:100px }
.ogm-pointer-buttons button[data-pointer-action='drag'] { width:58px; height:58px; bottom:100px; right:12px }
.ogm-pointer-buttons button[aria-pressed='true'] { background:color-mix(in srgb,currentColor 28%,transparent) !important; outline:3px solid color-mix(in srgb,currentColor 22%,transparent) }
.ogm-pointer-zoom { position:absolute; right:98px; bottom:80px; display:flex; flex-direction:column;
  background:var(--ogm-pointer-surface); border:1px solid var(--ogm-pointer-rim); border-radius:26px; overflow:hidden }
.ogm-pointer-zoom button { position:static; width:50px; height:50px; border:0 !important; border-radius:0 !important; background:transparent !important }
.ogm-pointer-zoom button+button { border-top:1px solid color-mix(in srgb,currentColor 35%,transparent) !important }
.ogm-pointer-zoom button:focus-visible { outline-offset:-3px }
.ogm-pointer-legend { position:absolute; box-sizing:border-box; left:calc(16px + env(safe-area-inset-left,0px)); bottom:calc(16px + env(safe-area-inset-bottom,0px));
  display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px; min-height:44px; max-width:calc(100% - 32px); padding:6px 16px;
  border-radius:22px; border:1px solid color-mix(in srgb,currentColor 34%,transparent); background:var(--ogm-glass-fill,var(--ogm-pointer-surface));
  font:700 calc(0.9375rem * var(--ogm-text-scale,1))/1 var(--ogm-font-display,system-ui); color:var(--ogm-ink-ink,white) }
.ogm-pointer-legend span { display:flex; align-items:center; gap:7px }
.ogm-pointer-legend-pc { left:calc(24px + env(safe-area-inset-left,0px)); bottom:calc(24px + env(safe-area-inset-bottom,0px));
  max-width:calc(100% - 48px); min-height:52px; gap:8px 22px; padding:0 20px; border-radius:26px;
  border-color:color-mix(in srgb,white 34%,transparent); background:var(--ogm-component-pc-legend-fill,var(--ogm-glass-fill,var(--ogm-pointer-surface)));
  font-size:calc(1.0625rem * var(--ogm-text-scale,1)) }
.ogm-pointer-legend-pc .ogm-pointer-keys { display:grid; grid-template-columns:repeat(3,16px); grid-template-rows:repeat(2,16px); gap:2px }
.ogm-pointer-keys b { display:grid; place-items:center; border:1.5px solid currentColor; border-radius:4px;
  font:800 calc(0.5625rem * var(--ogm-text-scale,1))/1 var(--ogm-font-body,system-ui) }
.ogm-pointer-keys b:first-child { grid-column:2 }
.ogm-pointer-keys b:nth-child(n+2) { grid-row:2 }
.ogm-pointer-controls [hidden] { display:none }
@media (orientation:landscape) {
  .ogm-pointer-buttons { bottom:calc(30px + env(safe-area-inset-bottom,0px)) }
  .ogm-pointer-zoom { right:96px; bottom:78px }
}
@media (max-height:300px) {
  .ogm-pointer-buttons { bottom:calc(12px + env(safe-area-inset-bottom,0px)) }
  .ogm-pointer-buttons button[data-pointer-action='drag'] { bottom:90px }
}
`;

type ButtonSource = 'touch' | 'keyboard';
type PointerAction = 'primary' | 'secondary' | 'drag' | 'in' | 'out';
type ViewOptions = {
  document: Document;
  layer: HTMLElement;
  surface: string;
  rim: string;
  controls: PointerControls;
  createButton(label: string, action?: string, onDisabled?: () => void): HTMLButtonElement;
  signal: AbortSignal;
  enabled(): boolean;
  flushMotion(): void;
  tap(source: ButtonSource, button: 'primary' | 'secondary'): void;
  drag(source: ButtonSource): void;
  dragDisabled(): void;
  zoom(source: ButtonSource, direction: number): void;
};

export function createPointerView(options: ViewOptions) {
  const { document, layer } = options;
  if (!document.getElementById('ogm-pointer-style')) {
    const style = document.createElement('style');
    style.id = 'ogm-pointer-style';
    style.textContent = styles;
    document.head.append(style);
  }
  const element = (className: string) => {
    const result = document.createElement('div');
    result.className = className;
    return result;
  };
  const button = (
    label: string,
    action: PointerAction,
    icon: string,
    size: number,
    activate: (source: ButtonSource) => void,
    onDisabled?: () => void,
  ) => {
    const binding = action === 'in' || action === 'out' ? undefined : options.controls[action];
    const result = options.createButton(label, binding, onDisabled);
    result.dataset.pointerAction = action;
    result.insertAdjacentHTML('afterbegin', glyph(icon, size));
    result.style.color = 'var(--ogm-ink-ink, white)';
    result.style.touchAction = 'manipulation';
    result.addEventListener(
      'click',
      (event) => {
        if (!options.enabled() || result.hasAttribute('aria-disabled')) return;
        options.flushMotion();
        activate(event.detail === 0 ? 'keyboard' : 'touch');
      },
      { signal: options.signal },
    );
    return result;
  };
  const root = element('ogm-pointer-controls');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Game pointer controls');
  root.style.setProperty('--ogm-pointer-surface', options.surface);
  root.style.setProperty('--ogm-pointer-rim', options.rim);
  const surface = element('ogm-pointer-surface');
  surface.tabIndex = 0;
  surface.setAttribute('role', 'group');
  surface.setAttribute('aria-label', 'Game pointer');
  const arrow = element('ogm-pointer-cursor');
  arrow.setAttribute('aria-hidden', 'true');
  const box = element('ogm-pointer-box');
  box.setAttribute('aria-hidden', 'true');
  const trail = element('ogm-pointer-trail');
  trail.setAttribute('aria-hidden', 'true');
  trail.innerHTML =
    '<svg width="120" height="120" viewBox="0 0 120 120" overflow="visible"><circle cx="24" cy="96" r="26" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.5"/><path d="M40 82 94 30" stroke="currentColor" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round"/></svg>';
  const buttons = element('ogm-pointer-buttons');
  const primary = button('Click', 'primary', icons.click, 38, (source) => options.tap(source, 'primary'));
  const secondary = button('Right-click', 'secondary', icons.secondary, 28, (source) =>
    options.tap(source, 'secondary'),
  );
  const drag = button('Drag', 'drag', icons.drag, 28, options.drag, options.dragDisabled);
  const zoom = element('ogm-pointer-zoom');
  zoom.setAttribute('role', 'group');
  zoom.setAttribute('aria-label', 'Zoom');
  zoom.append(button('Zoom in', 'in', icons.plus, 24, (source) => options.zoom(source, 1)));
  zoom.append(button('Zoom out', 'out', icons.minus, 24, (source) => options.zoom(source, -1)));
  buttons.append(primary, secondary, drag, zoom);
  const legend = element('ogm-pointer-legend');
  legend.hidden = true;
  legend.setAttribute('aria-label', 'Gamepad pointer controls');
  legend.innerHTML = [
    [glyph(icons.stick), 'Move'],
    [glyph(face(2)), 'Click'],
    [glyph(face(3)), 'Right-click'],
    [glyph(face(0)), 'Drag'],
    [glyph(icons.shoulders, 40, 40, 24), 'Zoom'],
  ]
    .map(([icon, label]) => `<span>${icon}${label}</span>`)
    .join('');
  const pcLegend = element('ogm-pointer-legend ogm-pointer-legend-pc');
  pcLegend.hidden = true;
  pcLegend.setAttribute('role', 'group');
  pcLegend.setAttribute('aria-label', 'PC controls');
  pcLegend.innerHTML = [
    [
      '<span class="ogm-pointer-keys" role="img" aria-label="W, A, S, D"><b>W</b><b>A</b><b>S</b><b>D</b></span>',
      'Walk',
    ],
    [glyph(icons.look, 34, 32, 26, 'Move mouse'), 'Look'],
    [glyph(icons.click, 26, 24, 26, 'Left click'), 'Attack'],
    [glyph(icons.secondary, 26, 24, 26, 'Right click'), 'Block'],
  ]
    .map(([icon, label]) => `<span>${icon}${label}</span>`)
    .join('');
  root.append(surface, trail, box, arrow, buttons, legend, pcLegend);
  layer.append(root);
  return { root, surface, arrow, box, trail, buttons, drag, legend, pcLegend };
}

type PointerView = {
  root: HTMLElement;
  surface: HTMLElement;
  arrow: HTMLElement;
  box: HTMLElement;
  trail: HTMLElement;
  buttons: HTMLElement;
  drag: HTMLButtonElement;
  legend: HTMLElement;
  pcLegend: HTMLElement;
};
export function paintPointerView(
  view: PointerView,
  rect: PointerRect,
  state: CursorState,
  pointing: PointerPoint | undefined,
  pcActive: boolean,
  coarse: boolean,
  hint: boolean,
  pcHint: boolean,
): void {
  const layer = view.root.getBoundingClientRect();
  const left = rect.left - layer.left;
  const top = rect.top - layer.top;
  const { position, dragFrom, source } = state;
  const x = (value: number) => left + value * rect.width;
  const y = (value: number) => top + value * rect.height;
  Object.assign(view.surface.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  Object.assign(view.arrow.style, { left: `${x(position.x)}px`, top: `${y(position.y)}px` });
  const dragging = dragFrom !== undefined;
  if (view.root.dataset.drag !== String(dragging)) {
    view.root.dataset.drag = String(dragging);
    view.arrow.innerHTML = glyph(dragging ? icons.drag : icons.arrow, 34);
  }
  view.drag.setAttribute('aria-pressed', String(dragging));
  view.arrow.hidden = pcActive;
  view.box.hidden = pcActive || !dragging;
  if (dragFrom)
    Object.assign(view.box.style, {
      left: `${Math.min(x(position.x), x(dragFrom.x))}px`,
      top: `${Math.min(y(position.y), y(dragFrom.y))}px`,
      width: `${Math.abs(position.x - dragFrom.x) * rect.width}px`,
      height: `${Math.abs(position.y - dragFrom.y) * rect.height}px`,
    });
  view.trail.hidden = pcActive || !pointing || dragging;
  if (pointing) Object.assign(view.trail.style, { left: `${x(pointing.x) - 24}px`, top: `${y(pointing.y) - 96}px` });
  view.buttons.hidden =
    view.root.dataset.controls === 'hide' ||
    (view.root.dataset.controls !== 'show' && (pcActive || source === 'gamepad' || (!coarse && source !== 'touch')));
  view.legend.hidden = source !== 'gamepad' || !hint;
  view.pcLegend.hidden = !pcActive || !pcHint;
}
