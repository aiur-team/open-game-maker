// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const names = (root, group) => [...root.querySelectorAll(`[aria-labelledby="${group}"] button`)].map((b) => b.textContent);
const pressed = (root, group) =>
  [...root.querySelectorAll(`[aria-labelledby="${group}"] button`)].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const button = (root, group, name) => [...root.querySelectorAll(`[aria-labelledby="${group}"] button`)].find((b) => b.textContent === name);

describe('Model, class and effort by page (#2158, round 2)', () => {
  it('Settings: class and effort options follow the chosen model', () => {
    const root = preview('SettingsModels2158.dc.html');
    expect(names(root, 'sm-model')).toEqual(['Claude', 'Codex']);
    expect(names(root, 'sm-class')).toEqual(['gpt-6.1-terra', 'gpt-6.1-mini']);
    button(root, 'sm-effort', 'xhigh').click();
    button(root, 'sm-model', 'Claude').click();
    expect(names(root, 'sm-class')).toEqual(['Opus 5.5', 'Fable', 'Sonnet 5']);
    expect(pressed(root, 'sm-class')).toEqual(['Opus 5.5']);
    expect(names(root, 'sm-effort')).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(pressed(root, 'sm-effort')).toEqual(['xhigh']);
    button(root, 'sm-effort', 'max').click();
    // Codex has no max: the top step clamps to xhigh
    button(root, 'sm-model', 'Codex').click();
    expect(pressed(root, 'sm-effort')).toEqual(['xhigh']);
    expect(root.querySelector('[data-part="summary"]').textContent).toContain('Codex gpt-6.1-terra · xhigh');
  });

  it('Settings has no light mode, no dollar toggle and a bar for every percentage', () => {
    for (const role of ['maker', 'admin']) {
      const root = preview('SettingsModels2158.dc.html', { role });
      expect(root.textContent).not.toContain('Light mode');
      expect(root.textContent).not.toContain('$');
      expect(root.querySelector('[aria-label="Show dollars"]')).toBeNull();
      expect(root.querySelectorAll('[data-part="resources"] [role="meter"]')).toHaveLength(2);
    }
  });

  it('ticket pane: the ticket keeps its own pick and leaves the Settings default alone', () => {
    const root = preview('SettingsModels2158.dc.html', { page: 'ticket' });
    expect(root.querySelector('[data-part="ticket-chip"]').textContent).toContain('Claude Opus 5.5 · high');
    button(root, 'tk-class', 'Fable').click();
    expect(root.querySelector('[data-part="ticket-chip"]').textContent).toContain('Claude Fable · high');
    expect(root.querySelector('[data-part="ticket-summary"]').textContent).toContain('Settings default is Codex gpt-6.1-terra · medium');
    root.querySelector('[data-part="ticket-chip"]').click();
    expect(root.querySelector('[data-part="ticket-sheet"]')).toBeNull();
  });

  it('Resources: each model has a bar, its reset or an explicit unknown', () => {
    const root = preview('SettingsModels2158.dc.html', { page: 'resources' });
    const claude = root.querySelector('[data-model="claude"]');
    expect(claude.querySelector('[role="meter"]').getAttribute('aria-valuenow')).toBe('74');
    expect(claude.textContent).toContain('Resets Thu 17 Dec, 9:00 AM PST');
    expect(root.querySelector('[data-model="codex"] .unk').textContent).toBe('Reset time unknown');
  });

  it('Admin › Resources: read-only priority order in config order, admins only', () => {
    const root = preview('SettingsModels2158.dc.html', { page: 'admin', role: 'admin' });
    const routes = [...root.querySelectorAll('[data-part="priority"] [data-route]')].map((r) => r.getAttribute('data-route'));
    expect(routes).toEqual(['claude@second', 'codex@gamebuilder', 'claude@default', 'openrouter:anthropic/claude-sonnet-5']);
    expect(root.querySelector('[data-part="priority"]').textContent).toContain('READ-ONLY');
    expect(root.querySelectorAll('[data-part="priority"] [role="meter"]')).toHaveLength(4);
    // unknown reading: a hatched bar and "?", never a made-up percentage
    const last = root.querySelector('[data-route="openrouter:anthropic/claude-sonnet-5"] [role="meter"]');
    expect(last.className).toContain('unk');
    expect(last.getAttribute('aria-valuenow')).toBe('');
    const maker = preview('SettingsModels2158.dc.html', { page: 'admin', role: 'maker' });
    expect(maker.querySelector('[data-part="priority"]')).toBeNull();
    expect(maker.textContent).not.toContain('$');
  });
});
