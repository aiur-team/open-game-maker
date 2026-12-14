import { chromium } from 'playwright';
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const refs = 'assets-local/review/glass-refs-20261129';
const out = path.join(process.env.TMPDIR, 'glass-matched');
await mkdir(out, { recursive: true });
const cases = [
  [
    'dark-close-markup-share.jpg',
    'dark',
    [
      [35, 36, 145, 145, 'close'],
      [35, 218, 145, 299, 'pair'],
    ],
  ],
  [
    'dark-toolbar-stack.jpg',
    'dark',
    [
      [21, 12, 146, 144, 'back'],
      [21, 193, 146, 144, 'ring'],
      [21, 373, 146, 299, 'pair'],
      [21, 781, 146, 618, 'segments'],
    ],
  ],
  ['dark-address-bar.jpg', 'dark', [[27, 38, 1004, 144, 'address']]],
  [
    'light-address-bar-tabs.png',
    'light',
    [
      [70, 226, 1005, 146, 'address'],
      [1181, 64, 146, 309, 'pair'],
    ],
  ],
  [
    'light-back-progress-more.jpg',
    'light',
    [
      [26, 35, 146, 146, 'back'],
      [26, 215, 146, 146, 'ring'],
      [26, 395, 146, 146, 'more'],
    ],
  ],
];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
for (const [name, theme, controls] of cases) {
  const ref = path.join(refs, name);
  const { width, height } = await sharp(ref).metadata();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:43179/review/glass-controls/?theme=${theme}`);
  await page.evaluate(
    ({ theme, controls, name }) => {
      const scene = document.querySelector('.scene');
      const back = document.querySelector('[aria-label="Back"]').cloneNode(true);
      const ring = document.querySelector('.glass-control--ring').cloneNode(true);
      const more = document.querySelector('[aria-label="More"]').cloneNode(true);
      const pair = document.querySelector('.stack:nth-child(2) > .glass-control').cloneNode(true);
      const segments = document.querySelector('.glass-control--segmented').cloneNode(true);
      const address = document.querySelector('.wide').cloneNode(true);
      scene.innerHTML = '';
      scene.style.cssText = `position:relative;width:100vw;height:100vh;min-height:0;padding:0;background:${theme === 'dark' ? (name === 'dark-close-markup-share.jpg' ? '#222120' : name === 'dark-address-bar.jpg' ? '#222224' : '#161718') : name === 'light-back-progress-more.jpg' ? '#fff' : '#e9eaea'}`;
      for (const [x, y, w, h, type] of controls) {
        let el = { back, ring, more, pair, segments, address, close: back }[type].cloneNode(true);
        if (type === 'close') el.querySelector('svg').innerHTML = '<path d="M5 5l14 14M19 5 5 19"/>';
        if (type === 'address') {
          el.querySelector('span').textContent = 'reddit.com';
          const menu = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          menu.setAttribute('viewBox', '0 0 24 24');
          menu.innerHTML = '<path d="M4 6h16M4 12h16M4 18h12"/>';
          el.prepend(menu);
          el.style.gap = '12px';
        }
        if (type === 'pair' && name === 'light-address-bar-tabs.png') {
          el.children[0].querySelector('svg').innerHTML = '<path d="M12 4v16M4 12h16"/>';
          el.children[1].querySelector('svg').innerHTML =
            '<rect x="7" y="7" width="12" height="12" rx="2"/><path d="M15 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>';
        }
        if (type === 'pair' && name === 'dark-close-markup-share.jpg') {
          el.children[0].querySelector('svg').innerHTML =
            '<circle cx="12" cy="12" r="9"/><path d="M9 18l3-12 3 12M10 14h4"/>';
        }
        if (type === 'segments') {
          el.append(el.firstElementChild.cloneNode(true));
          el.children[1].setAttribute('aria-pressed', 'false');
          el.children[2].setAttribute('aria-pressed', 'true');
          el.children[0].querySelector('svg').innerHTML =
            '<path d="M4 16a8 8 0 0 1 14-10 6 6 0 0 0-7 10H4zM14 11a5 5 0 1 1 0 10 5 5 0 0 1 0-10z" fill="currentColor" stroke="none"/>';
          el.children[1].querySelector('svg').innerHTML =
            '<path d="M7 5h10M5 8h14M5 11h14l-1 8H6z" fill="currentColor"/>';
          el.children[2].querySelector('svg').innerHTML =
            '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/><path d="m10 9-3 3 3 3m4-6 3 3-3 3" stroke="#444"/>';
          el.children[3].querySelector('svg').innerHTML =
            '<rect x="5" y="7" width="11" height="14" rx="2" fill="currentColor" stroke="none"/><path d="M12 3h6a2 2 0 0 1 2 2v11h-2" fill="currentColor"/>';
          for (const index of [0, 1, 3]) el.children[index].style.color = '#999';
        }
        if (type === 'pair' && name === 'dark-toolbar-stack.jpg') {
          el.children[0].querySelector('svg').innerHTML =
            '<circle cx="7" cy="5" r="2.5"/><circle cx="7" cy="19" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M7 7.5v9M18 16.5v-7a4 4 0 0 0-4-4H12m2-3-3 3 3 3"/>';
          el.children[1].querySelector('svg').innerHTML = '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>';
        }
        const scale = (type === 'address' ? h : w) / 50;
        el.style.cssText = `position:absolute;left:${x / scale}px;top:${y / scale}px;width:${w / scale}px;height:${h / scale}px;min-width:0;min-height:0;zoom:${scale};`;
        if (type === 'pair' || type === 'segments') {
          el.style.flexDirection = 'column';
          el.style.justifyContent = 'space-around';
        }
        if (type === 'address') {
          el.style.padding = '0 18px';
          el.querySelector('span').style.textAlign = 'center';
        }
        scene.append(el);
      }
    },
    { theme, controls, name },
  );
  const render = path.join(out, `${path.parse(name).name}-render.png`);
  await page.screenshot({ path: render });
  await sharp({ create: { width: width * 2 + 20, height, channels: 3, background: '#d5d5d5' } })
    .composite([
      { input: ref, left: 0, top: 0 },
      { input: render, left: width + 20, top: 0 },
    ])
    .png()
    .toFile(path.join(out, `${path.parse(name).name}-comparison.png`));
  for (const [index, [x, y, w, h, type]] of controls.entries()) {
    const samples = {
      top: { left: x + w * 0.4, top: y - 3, width: w * 0.2, height: 15 },
      bottom: { left: x + w * 0.4, top: y + h - 12, width: w * 0.2, height: 15 },
      left: { left: x - 3, top: y + h * 0.4, width: 15, height: h * 0.2 },
      right: { left: x + w - 12, top: y + h * 0.4, width: 15, height: h * 0.2 },
    };
    for (const [edge, sample] of Object.entries(samples)) {
      const crop = Object.fromEntries(Object.entries(sample).map(([key, value]) => [key, Math.round(value)]));
      crop.left = Math.max(0, crop.left);
      crop.top = Math.max(0, crop.top);
      crop.width = Math.min(crop.width, width - crop.left);
      crop.height = Math.min(crop.height, height - crop.top);
      const enlarge = async (input) =>
        sharp(input)
          .extract(crop)
          .resize({ width: crop.width * 3, kernel: 'nearest' })
          .png()
          .toBuffer();
      const a = await enlarge(ref);
      const b = await enlarge(render);
      await sharp({ create: { width: crop.width * 6 + 12, height: crop.height * 3, channels: 3, background: '#ddd' } })
        .composite([
          { input: a, left: 0, top: 0 },
          { input: b, left: crop.width * 3 + 12, top: 0 },
        ])
        .png()
        .toFile(path.join(out, `${path.parse(name).name}-${index}-${type}-${edge}-3x.png`));
    }
  }
  await page.close();
}
await browser.close();
