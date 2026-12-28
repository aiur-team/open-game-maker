// @vitest-environment jsdom
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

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

describe('Model, class and effort by page (#2158)', () => {
  it('places the ticket variants and their context beside the existing Ticket board', () => {
    const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
    const ticket = canvas.order.indexOf('WorkflowProgress.dc.html');
    expect(canvas.order.slice(ticket + 1, ticket + 3)).toEqual([
      'SettingsModels2158Ticket.dc.html',
      'SettingsModels2158TicketDesktop.dc.html',
    ]);
    expect(canvas.boards['SettingsModels2158Ticket.dc.html'].page).toBe('review');
    expect(canvas.notes['ticket-models-2158-r4']).toMatchObject({ page: 'review' });
    expect(canvas.notes['ticket-models-2158-r4'].text).toContain('Where this sits:');
  });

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

  it('Settings says task, not ticket, for new-work defaults', () => {
    const root = preview('SettingsModels2158.dc.html');
    expect(root.querySelector('[data-part="defaults"]').textContent).toContain('New tasks');
    expect(root.querySelector('[data-part="summary"]').textContent).toContain('Your next task runs on');
    expect(root.textContent).not.toMatch(/ticket/i);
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

  it.each(['', 'Desktop'])('the existing Task tab%s contains the task picker and workflow', (suffix) => {
    const root = preview(`SettingsModels2158Ticket${suffix}.dc.html`);
    const picker = root.querySelector('[data-part="ticket-inline"]');
    expect(picker).not.toBeNull();
    const details = picker.closest('[aria-label="Task details"]');
    expect(details).not.toBeNull();
    expect(root.querySelector('#view-ticket').checked).toBe(true);
    expect(root.querySelector('label[for="view-ticket"]').textContent).toBe('Task');
    expect(picker.textContent).toContain('This task');
    expect(root.querySelector('[aria-label="Workflow stages and reviews"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Task timeline"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Visual updates"]')).not.toBeNull();
    // Creator note: the task context card and its requests lead the tab; model settings sit at the bottom.
    const visible = details.querySelector('.state-progress');
    const first = visible.firstElementChild;
    expect(first.getAttribute('aria-label')).toBe('Task context');
    expect(first.nextElementSibling.getAttribute('aria-label')).toBe('Requests');
    const sections = [...details.querySelectorAll(':scope > *')];
    const pickerSection = sections.findIndex((section) => section.contains(picker));
    expect(pickerSection).toBe(sections.length - 1);
    expect(sections.findIndex((section) => section.getAttribute('aria-label') === 'Visual updates')).toBeLessThan(
      pickerSection,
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

  it('Activity opens the existing chat; the picker stays in its Task tab', () => {
    const activity = preview('Activity.dc.html');
    expect(activity.querySelector('a[href="TicketChat.dc.html"]')).not.toBeNull();
    const ticket = preview('TicketChat.dc.html');
    expect(ticket.querySelector('[data-part="ticket-inline"]')).toBeNull();
    const tab = ticket.querySelector('[aria-label="Chat pane view"] a');
    expect(tab.textContent).toBe('Task');
    const progress = preview(tab.getAttribute('href'));
    expect(progress.querySelector('#view-ticket').checked).toBe(true);
    expect(progress.querySelector('[aria-label="Task details"] [data-part="ticket-inline"]')).not.toBeNull();
    progress.querySelector('label[for="view-messages"]').click();
    expect(progress.querySelector('#view-messages').checked).toBe(true);
  });

  it('keeps keyboard focus in the Task tab after changing the model and effort', async () => {
    const root = preview('SettingsModels2158Ticket.dc.html', {}, document);
    choose(root, 'tk-model', 'Codex');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement.textContent).toBe('Codex');
    expect(document.activeElement.closest('[aria-label="Task details"]')).not.toBeNull();
    choose(root, 'tk-model', 'Claude');
    choose(root, 'tk-effort', 'max');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement.getAttribute('aria-labelledby')).toBe('tk-effort');
    expect(document.activeElement.value).toBe('max');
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
    const navigation = root.querySelector('nav[aria-label="Admin sections"]');
    expect(navigation.querySelector('[aria-current="page"]').textContent).toBe('Resources');
    expect([...navigation.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      'Admin.dc.html',
      'ProdAdminBuilds.dc.html',
      'ProdAdminIntake.dc.html',
    ]);
    expect(root.querySelectorAll('[data-part="priority"] [role="meter"]')).toHaveLength(3);
    // An unknown value must not be exposed as a numeric zero to assistive technology.
    const last = root.querySelector('[data-route="openrouter:anthropic/claude-sonnet-5"]');
    expect(last.querySelector('.pill')?.textContent).toBe('Sonnet 5');
    expect(last.getAttribute('aria-label')).toBe('openrouter:anthropic/claude-sonnet-5');
    expect(last.querySelector('[role="meter"]')).toBeNull();
    expect(last.querySelector('[aria-label="openrouter:anthropic/claude-sonnet-5 allowance unknown"]')).not.toBeNull();
    expect(last.querySelector('.unk')).not.toBeNull();
    const maker = preview('SettingsModels2158.dc.html', { page: 'admin', role: 'maker' });
    expect(maker.querySelector('[data-part="priority"]')).toBeNull();
    expect(maker.textContent).not.toContain('$');
  });

  it('Admin model bars show class usage as portions of the whole allowance', () => {
    const root = preview('SettingsModels2158.dc.html', { page: 'admin', role: 'admin' });
    const claude = root.querySelector('[data-model="claude"]');
    const meter = claude.querySelector('[role="meter"]');
    const parts = [...claude.querySelectorAll('[data-class-usage]')];
    expect(parts.map((part) => part.textContent.trim())).toEqual(['Opus 5.5 15%', 'Fable 7%', 'Sonnet 5 4%']);
    expect(parts.reduce((sum, part) => sum + Number(part.getAttribute('data-class-usage')), 0)).toBe(26);
    expect(meter.getAttribute('aria-valuenow')).toBe('26');
    const claudeAccounts = ['claude@second', 'claude@default'].map((route) =>
      Number(root.querySelector(`[data-route="${route}"] [role="meter"]`).getAttribute('aria-valuenow')),
    );
    expect(Math.min(...claudeAccounts)).toBe(100 - Number(meter.getAttribute('aria-valuenow')));
    expect([...meter.querySelectorAll('[data-segment]')].map((part) => part.style.width)).toEqual([
      '15%',
      '7%',
      '4%',
    ]);
    expect(claude.textContent).toContain('74%');
  });
});
