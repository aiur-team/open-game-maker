// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const control = (root, group) => root.querySelector(`[aria-labelledby="${group}"]`);
const options = (root, group) => [...control(root, group).querySelectorAll('button, option')];
const names = (root, group) => options(root, group).map((o) => o.textContent);
const pressed = (root, group) =>
  options(root, group)
    .filter((o) => o.selected || o.getAttribute('aria-pressed') === 'true')
    .map((o) => o.textContent);
const choose = (root, group, name) => {
  const groupControl = control(root, group);
  if (groupControl.tagName === 'SELECT') {
    groupControl.value = name;
    groupControl.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    options(root, group)
      .find((o) => o.textContent === name)
      .click();
  }
};

describe('Model, class and effort by page (#2158, round 2)', () => {
  it('Settings: class and effort options follow the chosen model', () => {
    const root = preview('SettingsModels2158.dc.html');
    expect(names(root, 'sm-model')).toEqual(['Claude', 'Codex']);
    expect(names(root, 'sm-class')).toEqual(['gpt-6.1-terra', 'gpt-6.1-mini']);
    choose(root, 'sm-effort', 'xhigh');
    choose(root, 'sm-model', 'Claude');
    expect(names(root, 'sm-class')).toEqual(['Opus 5.5', 'Fable', 'Sonnet 5']);
    expect(pressed(root, 'sm-class')).toEqual(['Opus 5.5']);
    expect(names(root, 'sm-effort')).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(pressed(root, 'sm-effort')).toEqual(['xhigh']);
    choose(root, 'sm-class', 'Fable');
    choose(root, 'sm-model', 'Claude');
    expect(pressed(root, 'sm-class')).toEqual(['Fable']);
    expect(control(root, 'sm-effort').tagName).toBe('SELECT');
    choose(root, 'sm-effort', 'max');
    // Codex has no max: the top step clamps to xhigh
    choose(root, 'sm-model', 'Codex');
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

  it.each(['phone', 'desktop'])('ticket pane (%s): controls stay inline and only change this ticket', (layout) => {
    const root = preview('SettingsModels2158.dc.html', { page: 'ticket', layout });
    const picker = root.querySelector('[data-part="ticket-inline"]');
    expect(picker).not.toBeNull();
    expect(root.querySelector('[aria-label="Open game conversation"]')?.getAttribute('href')).toBe(
      'Conversation.dc.html',
    );
    expect(root.querySelector('[aria-label="Chat pane view"] a')?.getAttribute('href')).toBe(
      `WorkflowProgress.dc.html?usage=${layout}#ticket`,
    );
    expect(picker.querySelector('[aria-labelledby="tk-model"]')).not.toBeNull();
    expect(picker.querySelector('[aria-labelledby="tk-class"]')).not.toBeNull();
    expect(picker.querySelector('[aria-labelledby="tk-effort"]')).not.toBeNull();
    expect(root.querySelector('[role="dialog"], .sheet, .scrim')).toBeNull();
    expect(root.querySelector('.thread')).not.toBeNull();
    expect(root.querySelector('[data-part="ticket-summary"]').textContent).toContain('Claude Opus 5.5 · high');
    choose(root, 'tk-class', 'Fable');
    choose(root, 'tk-model', 'Claude');
    expect(root.querySelector('[data-part="ticket-summary"]').textContent).toContain('Claude Fable · high');
    expect(root.querySelector('[data-part="ticket-summary"]').textContent).toContain(
      'Settings default is Codex gpt-6.1-terra · medium',
    );
    expect(control(root, 'tk-effort').tagName).toBe('SELECT');
    choose(root, 'tk-effort', 'max');
    choose(root, 'tk-model', 'Codex');
    expect(names(root, 'tk-class')).toEqual(['gpt-6.1-terra', 'gpt-6.1-mini']);
    expect(pressed(root, 'tk-effort')).toEqual(['xhigh']);
    expect(root.querySelector('[data-part="ticket-summary"]').textContent).toContain('Codex gpt-6.1-terra · xhigh');
  });

  it.each(['settings', 'resources', 'admin'])('%s uses the existing screen without a new overlay', (page) => {
    const root = preview('SettingsModels2158.dc.html', { page, role: 'admin' });
    expect(root.querySelector('[role="dialog"], .sheet, .scrim')).toBeNull();
  });

  it('Activity opens the existing ticket chat with the picker and can return from Ticket to Messages', () => {
    const activity = preview('Activity.dc.html');
    expect(activity.querySelector('a[href="TicketChat.dc.html"]')).not.toBeNull();
    const ticket = preview('TicketChat.dc.html');
    expect(ticket.querySelector('[data-part="ticket-inline"]')).not.toBeNull();
    const progress = preview(ticket.querySelector('[aria-label="Chat pane view"] a').getAttribute('href'));
    expect(progress.querySelector('[data-usage-return]')?.getAttribute('href')).toBe('TicketChat.dc.html');
  });

  it('the desktop ticket returns to the desktop chat from Ticket to Messages', () => {
    const ticket = preview('SettingsModels2158.dc.html', { page: 'ticket', layout: 'desktop' });
    const progress = preview(ticket.querySelector('[aria-label="Chat pane view"] a').getAttribute('href'));
    expect(progress.querySelector('[data-usage-return]')?.getAttribute('href')).toBe(
      'SettingsModels2158TicketDesktop.dc.html',
    );
  });

  it.each(['phone', 'desktop'])('Settings (%s) links to its Resources variant with model usage', (layout) => {
    const root = preview('SettingsModels2158.dc.html', { layout });
    const destination = root.querySelector('[data-part="resources"]').getAttribute('href');
    expect(destination).toBe(
      layout === 'phone' ? 'SettingsModels2158Resources.dc.html' : 'SettingsModels2158ResourcesDesktop.dc.html',
    );
    const resourceScreen = preview(destination);
    expect(resourceScreen.querySelector('[data-part="models"]')).not.toBeNull();
    const expectedBack = layout === 'phone' ? 'SettingsModels2158.dc.html' : 'SettingsModels2158Desktop.dc.html';
    expect(resourceScreen.querySelector('[aria-label="Back"]').getAttribute('href')).toBe(expectedBack);
  });

  it('ticket chat opens at the latest message when the conversation overflows', async () => {
    const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    try {
      Object.defineProperty(Element.prototype, 'scrollHeight', {
        configurable: true,
        get() {
          return this.isConnected ? 1000 : 0;
        },
      });
      const root = preview('SettingsModels2158Ticket.dc.html');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(root.querySelector('.sm-ticket-thread').scrollTop).toBe(1000);
    } finally {
      Object.defineProperty(Element.prototype, 'scrollHeight', height);
    }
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
    const routes = [...root.querySelectorAll('[data-part="priority"] [data-route]')].map((r) =>
      r.getAttribute('data-route'),
    );
    expect(routes).toEqual([
      'claude@second',
      'codex@gamebuilder',
      'claude@default',
      'openrouter:anthropic/claude-sonnet-5',
    ]);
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
