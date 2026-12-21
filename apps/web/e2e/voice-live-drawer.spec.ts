import { expect, test, type Locator } from '@playwright/test';

import { artifactShot } from './support/artifact-shot';
import { installEditVoiceFixture } from './support/edit-voice-fixture';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => !isMobile, 'Live voice captions on the phone project');

// Kevin 2026-12-18 on the call screen: "add drawer background and make sure transcript isn't transparent".
async function drawerUnderCaptions(voice: Locator) {
  return voice.evaluate((dialog) => {
    const drawer = getComputedStyle(dialog, '::before');
    const box = dialog.getBoundingClientRect();
    const log = dialog.querySelector('[role="log"]')!.getBoundingClientRect();
    // Computed colours come back as rgb()/rgba() (0-255) or, from color-mix, color(srgb r g b / a) (0-1).
    const channels = (color: string) => {
      const values = color.match(/[\d.]+/g)!.map(Number);
      const srgb = color.startsWith('color(');
      const rgb = values.slice(0, 3).map((v) => (srgb ? v : v / 255));
      return { rgb, alpha: values[3] ?? 1 };
    };
    const opacity = (color: string) => channels(color).alpha;
    const alpha = (selector: string) => opacity(getComputedStyle(dialog.querySelector(selector)!).backgroundColor);
    const luminance = (color: string) => {
      const [r, g, b] = channels(color).rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const agent = getComputedStyle(dialog.querySelector('[data-speaker="assistant"]')!);
    const [light, dark] = [luminance(agent.backgroundColor), luminance(agent.color)].sort((a, b) => b - a);
    const top = box.top + parseFloat(drawer.top);
    const left = box.left + parseFloat(drawer.left);
    return {
      painted: drawer.content !== 'none' && opacity(drawer.backgroundColor) === 1,
      coversCaptions: top <= log.top && left <= log.left && parseFloat(drawer.bottom) === 0,
      agentAlpha: alpha('[data-speaker="assistant"]'),
      selfAlpha: alpha('[data-speaker="user"]'),
      readable: (light! + 0.05) / (dark! + 0.05) >= 4.5,
    };
  });
}

for (const viewport of [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
  { name: 'portrait', width: 390, height: 844, theme: 'light' },
  { name: 'portrait', width: 390, height: 844, theme: 'prism' },
]) {
  const name = `${viewport.name}${viewport.theme ? `-${viewport.theme}` : ''}`;
  test(`Live voice captions sit on an opaque drawer in ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const session = await installEditVoiceFixture(page);
    await session.start();
    if (viewport.theme)
      await page.evaluate((theme) => (document.documentElement.dataset.ogmTheme = theme), viewport.theme);
    session.send({ type: 'transcript', kind: 'final', text: 'Hello? Can you hear me?' });
    session.send({ type: 'agent_text', turn_id: 'builder-1', text: 'Yes, loud and clear.', final: true });
    await expect(session.voice.getByText('Yes, loud and clear.')).toBeVisible();

    expect(await drawerUnderCaptions(session.voice)).toEqual({
      painted: true,
      coversCaptions: true,
      agentAlpha: 1,
      selfAlpha: 1,
      readable: true,
    });
    await artifactShot(page, { path: testInfo.outputPath(`voice-drawer-${name}.png`), scale: 'css' });
  });
}
