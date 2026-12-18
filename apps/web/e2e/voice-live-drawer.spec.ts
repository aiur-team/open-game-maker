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
    const alpha = (selector: string) => {
      const color = getComputedStyle(dialog.querySelector(selector)!).backgroundColor;
      return color.startsWith('rgba') ? Number(color.split(',')[3]!.replace(')', '')) : 1;
    };
    const top = box.top + parseFloat(drawer.top);
    const left = box.left + parseFloat(drawer.left);
    return {
      painted: drawer.content !== 'none' && drawer.backgroundImage.includes('gradient'),
      coversCaptions: top <= log.top && left <= log.left && parseFloat(drawer.bottom) === 0,
      agentAlpha: alpha('[data-speaker="assistant"]'),
      selfAlpha: alpha('[data-speaker="user"]'),
    };
  });
}

for (const viewport of [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
]) {
  test(`Live voice captions sit on an opaque drawer in ${viewport.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const session = await installEditVoiceFixture(page);
    await session.start();
    session.send({ type: 'transcript', kind: 'final', text: 'Hello? Can you hear me?' });
    session.send({ type: 'agent_text', turn_id: 'builder-1', text: 'Yes, loud and clear.', final: true });
    await expect(session.voice.getByText('Yes, loud and clear.')).toBeVisible();

    expect(await drawerUnderCaptions(session.voice)).toEqual({
      painted: true,
      coversCaptions: true,
      agentAlpha: 1,
      selfAlpha: 1,
    });
    await artifactShot(page, { path: testInfo.outputPath(`voice-drawer-${viewport.name}.png`), scale: 'css' });
  });
}
