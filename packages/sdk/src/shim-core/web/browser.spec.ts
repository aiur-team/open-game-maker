import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

import type { observeFirstFrame } from './first-frame.js';

declare global {
  interface Window {
    firstFrame: { observeFirstFrame: typeof observeFirstFrame };
  }
}

/** Sixteen frames that reach the canvas only as copies; the last eight have a red half. */
async function copiedFrames() {
  let reports = 0;
  window.firstFrame.observeFirstFrame(() => (reports += 1));
  const gl = document.querySelector('canvas')!.getContext('webgl2', { antialias: false })!;
  const source = gl.createFramebuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer());
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, 200, 100);
  gl.bindFramebuffer(gl.FRAMEBUFFER, source);
  gl.framebufferRenderbuffer(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.RENDERBUFFER,
    gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer,
  );
  gl.scissor(100, 0, 100, 100);
  const packing = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packing);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, 64, gl.STREAM_READ);
  const reported: number[] = [];
  for (let frame = 0; frame < 16; frame += 1) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, source);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (frame >= 8) {
      gl.enable(gl.SCISSOR_TEST);
      gl.clearColor(1, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, 200, 100, 0, 0, 200, 100, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (frame < 15) await new Promise(requestAnimationFrame);
    reported.push(reports);
  }
  await Promise.resolve();
  const kept =
    gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) === source &&
    gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) === packing;
  return { early: reported[14], reports, kept, error: gl.getError() };
}

test('reports a picture that an engine copies to the canvas, and leaves it on the screen', async ({ page }) => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./first-frame.ts', import.meta.url))],
    bundle: true,
    format: 'iife',
    globalName: 'firstFrame',
    write: false,
  });
  await page.setContent('<body style="margin:0"><canvas width="200" height="100"></canvas>');
  await page.addScriptTag({ content: outputFiles[0]!.text });
  expect(await page.evaluate(copiedFrames)).toEqual({ early: 0, reports: 1, kept: true, error: 0 });
  const shown = await page.screenshot({ clip: { x: 150, y: 50, width: 1, height: 1 } });
  const colour = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const paint = document.createElement('canvas').getContext('2d')!;
    paint.drawImage(image, 0, 0);
    return [...paint.getImageData(0, 0, 1, 1).data];
  }, shown.toString('base64'));
  expect(colour).toEqual([255, 0, 0, 255]);
});
