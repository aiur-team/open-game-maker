import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';
import { inlineCssImages } from '../src/look/parity-inline-images.js';

const icon = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'%3E%3Cpath d='M0 0h9v9z'/%3E%3C/svg%3E")`;

it('accepts an inline CSS picture that the browser can decode, and no other', async () => {
  const browser = await launch(true, true);
  try {
    const page = await browser.newPage();
    const check = async (css: string) => {
      await page.setContent(`<style>i{display:block;width:9px;height:9px;${css}}</style><i></i>`);
      return page.evaluate(inlineCssImages);
    };
    const refused = ['inline CSS image cannot be verified'];
    expect(await check(`background:#000;mask:${icon}`)).toEqual([]);
    expect(await check(`background:${icon}, url(data:image/png;base64,AAAA)`)).toEqual(refused);
    expect(await check(`mask:url("data:image/svg+xml,%3Csvg")`)).toEqual(refused);
    expect(await check(`background:image-set(${icon} 1x) , ${icon}`)).toEqual([]);
  } finally {
    await browser.close();
  }
});
