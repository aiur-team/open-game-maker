import { describe, expect, it, vi } from 'vitest';
import * as pointCapture from './point-capture';
import { boundedCapture, describePoint, pointLabel, pointTarget } from './point';

describe('pointing at an element', () => {
  it('names the nearest library component rather than its child', () => {
    const item = document.createElement('div');
    item.className = 'ogm-glass-row ogm-glass-menu-item';
    const child = document.createElement('span');
    item.append(child);
    expect(pointTarget(child)).toEqual({ element: item, component: 'GlassMenuItem' });
  });

  it('distinguishes a textarea and falls back to a tag and class', () => {
    const textarea = document.createElement('textarea');
    textarea.className = 'ogm-glass-input';
    expect(pointTarget(textarea).component).toBe('GlassTextarea');
    const div = document.createElement('div');
    div.className = 'foo bar';
    expect(pointTarget(div).component).toBe('div.foo');
  });

  it.each([
    ['ogm-glass-pane ogm-glass-sheet', 'GlassSheet'],
    ['ogm-glass-pane ogm-glass-sheet ogm-dialog', 'GlassDialog'],
    ['ogm-glass-pane ogm-glass-menu', 'GlassMenu'],
    ['ogm-glass-pane ogm-glass-toast', 'GlassToast'],
    ['ogm-glass-choice ogm-choice-picture', 'GlassPictureChoice'],
    ['glass-asset-browser', 'GlassAssetBrowser'],
    ['catalogue-tile is-selected', 'AssetTile'],
    ['catalogue-tile catalogue-scope-tile', 'CatalogueScopeTile'],
    ['catalogue-audio-tile', 'AudioAssetTile'],
    ['ogm-glass-pane ogm-editor-picker', 'EditorPicker'],
    ['ogm-slider-field', 'GlassSlider'],
    ['ogm-want-buttons', 'GlassWantButtons'],
    ['ogm-adjust-tile', 'GlassAdjustTile'],
    ['ogm-drill-tally', 'GlassDrillTally'],
    ['new-dots', 'GlassStepDots'],
    ['ogm-glass-button ogm-summary-row', 'GlassSummaryRow'],
    ['new-font-preview', 'GlassFontPreview'],
    ['new-font-tile', 'GlassFontTile'],
    ['ogm-glass-pane ogm-dev-panel', 'GlassDevPanel'],
    ['ogm-dev-panel-actions', 'GlassDevPanelActions'],
    ['ogm-dev-control-group', 'GlassDevControlGroup'],
    ['ogm-dev-control', 'GlassDevControl'],
    ['ogm-dev-swatches', 'GlassDevSwatches'],
    ['ogm-glass-button ogm-dev-action', 'GlassDevAction'],
    ['ogm-editor-picks', 'GlassEditorPicks'],
    ['ogm-glass-button ogm-editor-pick', 'GlassEditorPick'],
  ])('names the specific component for %s', (classes, expected) => {
    const element = document.createElement('div');
    element.className = classes;
    const child = document.createElement('span');
    element.append(child);
    expect(pointTarget(child)).toEqual({ element, component: expected });
  });

  it('identifies the activity row and skips the unread count inside an orb', () => {
    const row = document.createElement('div');
    row.className = 'ogm-glass-row';
    const content = document.createElement('div');
    content.className = 'ogm-activity-content';
    row.append(content);
    expect(pointTarget(content)).toEqual({ element: row, component: 'GlassActivityRow' });

    const orb = document.createElement('button');
    orb.className = 'ogm-glass-orb';
    const badge = document.createElement('span');
    badge.className = 'ogm-glass-badge';
    badge.setAttribute('aria-hidden', 'true');
    orb.append(badge);
    expect(pointTarget(badge)).toEqual({ element: orb, component: 'GlassOrb' });
  });

  it('selects the whole slider when its input has an adjacent readout', () => {
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'ogm-glass-slider';
    expect(pointTarget(slider)).toEqual({ element: slider, component: 'GlassSlider' });

    const field = document.createElement('span');
    field.className = 'ogm-slider-field';
    const readout = document.createElement('output');
    field.append(slider, readout);
    expect(pointTarget(slider)).toEqual({ element: field, component: 'GlassSlider' });
    expect(pointTarget(readout)).toEqual({ element: field, component: 'GlassSlider' });
  });

  it.each([
    ['ogm-glass-chat-step', 'ogm-glass-chat-step-check', 'GlassChatStep'],
    ['ogm-glass-chat-step', 'ogm-glass-chat-step-dot', 'GlassChatStep'],
    ['ogm-glass-pane ogm-glass-empty-state', 'ogm-glass-empty-icon', 'GlassEmptyState'],
    ['ogm-glass-orb ogm-glass-reset', '', 'GlassControlReset'],
    ['ogm-selection-dots', 'filled', 'GlassSelectionDots'],
  ])('points to the library component when its inner control is tapped (%s, %s)', (root, part, component) => {
    const element = document.createElement('div');
    element.className = root;
    const child = document.createElement('span');
    child.className = part;
    element.append(child);
    expect(pointTarget(child)).toEqual({ element, component });
  });

  it('removes brackets and line breaks from labels carried in the note', () => {
    const element = document.createElement('div');
    element.setAttribute('aria-label', '[New]\n game');
    expect(pointLabel(element)).toBe('New game');
  });

  it.each([
    ['/admin/ui?filter=example#buttons', '/admin/ui'],
    [
      '/g/game-1?scene=moon+base&mode=edit&v=feature%2Fmoon&build=build-2&test=private#tools',
      '/g/game-1?mode=edit&v=feature%2Fmoon&scene=moon+base&build=build-2',
    ],
    ['/g/game-1/assets/scope?mode=edit#tools', '/g/game-1/assets/scope'],
  ])('captures the point route for %s', async (path, route) => {
    const original = location.href;
    history.replaceState(null, '', path);
    const element = document.createElement('button');
    try {
      const result = await describePoint(element, 'GlassButton', null, AbortSignal.abort());
      expect(result.route).toBe(route);
    } finally {
      history.replaceState(null, '', original);
    }
  });

  it.each(['/g/game-1', '/g/game-1?mode=edit&v=another-branch', '/g/game-1?mode=edit&v=moon#tools'])(
    'discards a crop if the editor location changes to %s during capture',
    async (next) => {
      const original = location.href;
      history.replaceState(null, '', '/g/game-1?mode=edit&v=moon');
      const capture = vi.spyOn(pointCapture, 'cropAround').mockImplementation(async () => {
        history.replaceState(null, '', next);
        return new Blob(['crop'], { type: 'image/webp' });
      });
      try {
        const element = document.createElement('button');
        const pointed = await describePoint(element, 'GlassButton', null, new AbortController().signal);
        expect(pointed.crop).toBeUndefined();
        expect(pointed.route).toBe('/g/game-1?mode=edit&v=moon');
      } finally {
        capture.mockRestore();
        history.replaceState(null, '', original);
      }
    },
  );

  it('continues without a crop if capture never finishes', async () => {
    vi.useFakeTimers();
    try {
      const capture = vi.fn<(signal: AbortSignal) => Promise<Blob | undefined>>(() => new Promise(() => {}));
      const result = boundedCapture(capture);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(result).resolves.toBeUndefined();
      expect(capture.mock.calls[0]?.[0].aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
