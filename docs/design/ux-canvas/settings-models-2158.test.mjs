// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const pressed = (root, group) =>
  [...root.querySelectorAll(`[aria-labelledby="${group}"] button`)].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.firstChild.textContent);
const button = (root, group, name) =>
  [...root.querySelectorAll(`[aria-labelledby="${group}"] button`)].find((b) => b.firstChild.textContent === name);

describe('Settings model usage board (#2158)', () => {
  it('keeps Resources as its own screen and lists each model with its reset or an explicit unknown', () => {
    const root = preview('SettingsModels2158.dc.html');
    expect(root.querySelector('[data-part="resources"]').getAttribute('href')).toBe('Resources.dc.html');
    const claude = root.querySelector('[data-model="claude"]');
    expect(claude.textContent).toContain('74%');
    expect(claude.textContent).toContain('Resets Thu 17 Dec, 9:00 AM PST');
    const codex = root.querySelector('[data-model="codex"]');
    expect(codex.querySelector('.unk').textContent).toBe('Reset time unknown');
  });

  it('never shows dollars or the dollar toggle to a non-admin', () => {
    const root = preview('SettingsModels2158.dc.html', { dollars: 'on' });
    expect(root.querySelector('[aria-label="Show dollars"]')).toBeNull();
    expect(root.textContent).not.toContain('$');
    expect(root.querySelector('[data-part="accounts"]')).toBeNull();
  });

  it('lets an admin turn dollars on and off', () => {
    const root = preview('SettingsModels2158.dc.html', { role: 'admin' });
    const toggle = root.querySelector('[aria-label="Show dollars"]');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(root.textContent).not.toContain('$200 / mo');
    toggle.click();
    expect(root.querySelector('[aria-label="Show dollars"]').getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('[data-part="accounts"]')).toHaveLength(2);
    expect(root.querySelector('[data-model="claude"] [data-part="accounts"]').textContent).toContain('second · 90%');
  });

  it('shows the effort default against the model it maps to', () => {
    const root = preview('SettingsModels2158.dc.html');
    expect(pressed(root, 'sm-model')).toEqual(['Codex']);
    button(root, 'sm-effort', 'xhigh').click();
    button(root, 'sm-model', 'Claude').click();
    // the top step keeps its place: Codex xhigh becomes Claude max
    expect(pressed(root, 'sm-effort')).toEqual(['max']);
    expect(root.querySelector('[data-part="summary"]').textContent).toContain('Claude (Opus 5.5) at max effort');
  });
});
