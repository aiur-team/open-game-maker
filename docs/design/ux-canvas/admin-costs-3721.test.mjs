// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const text = (element) => element.textContent.replace(/\s+/g, ' ').trim();
const provider = (root, id) => root.querySelector(`[data-provider="${id}"]`);
const press = (root, name) => [...root.querySelectorAll('button')].find((b) => text(b) === name).click();

describe('Admin costs and emergency stop (#3721)', () => {
  it('asks once before stopping everything, and says what stays online', () => {
    const root = preview('AdminCosts.dc.html');
    press(root, 'Stop all');
    const confirm = root.querySelector('[role="alertdialog"]');
    const [stops, keeps] = confirm.querySelectorAll('.ac-g');
    expect(text(stops)).not.toMatch(/sign-in|saves/);
    expect(text(keeps)).toContain('The app, sign-in and saves');
    expect(text(root)).not.toContain('All stopped');
    press(confirm, 'Stop all');
    expect(text(root)).toContain('All stopped');
    expect(text(provider(root, 'netlify'))).toContain('Deploys stopped');
    expect(text(root)).toContain('The app, sign-in, saves and published games still work');
  });

  it('never shows $0 for a provider without a reading, and names what the total leaves out', () => {
    const root = preview('AdminCosts.dc.html', { view: 'readings' });
    expect(text(provider(root, 'railway'))).toContain('No reading');
    expect(text(provider(root, 'railway'))).not.toContain('$0');
    expect(text(root.querySelector('[data-part="total"]'))).toContain('Railway not counted');
    expect(text(provider(root, 'cloudflare'))).toContain('Old reading');
  });

  it('offers the stop beside a provider only once it is over its limit', () => {
    const near = preview('AdminCosts.dc.html', { view: 'near' });
    expect(text(provider(near, 'voice'))).toContain('Near limit');
    expect(near.querySelector('.ac-li .btn.danger')).toBeNull();
    const over = preview('AdminCosts.dc.html', { view: 'over' });
    expect(text(provider(over, 'netlify'))).toContain('Over limit');
    expect(text(over.querySelector('.ac-li .btn.danger'))).toBe('Stop deploys');
  });

  it('turns one provider back on while the rest stay stopped', () => {
    const root = preview('AdminCosts.dc.html', { view: 'allStopped' });
    provider(root, 'images').querySelector('.ac-r').click();
    press(root, 'Turn back on');
    expect(text(provider(root, 'images'))).not.toContain('Stopped');
    expect(text(provider(root, 'voice'))).toContain('Stopped');
  });
});
