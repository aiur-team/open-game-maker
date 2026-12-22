import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const files = 'https://assets.example.test';
const file = (letter: string) => `${files}/blobs/sha256/${letter.repeat(64)}`;
let listener: ((event: Event) => void) | undefined;

/** The page's modules as in production, where the files have a site of their own. */
async function start(fetcher: () => Promise<Response>) {
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_ORIGIN', files);
  vi.stubGlobal('fetch', vi.fn(fetcher));
  const [{ refreshAssetPass }, { retryRefusedMedia }] = await Promise.all([
    import('./asset-pass'),
    import('./refused-media'),
  ]);
  retryRefusedMedia();
  return refreshAssetPass;
}
const pass = (name: string) => Response.json({ pass: name, userId: 'u1', refreshInMs: 60_000 });

/** What the browser does when a file is refused. The component's own listener sits on the element. */
function refuse(element: Element) {
  element.dispatchEvent(new Event('error'));
}
function draw(html: string) {
  document.body.innerHTML = html;
  const media = document.querySelector('img, video')!;
  const failed = vi.fn();
  media.addEventListener('error', failed);
  return { media, failed };
}

beforeEach(() => {
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => {
    if (args[0] === 'error') listener = args[1] as typeof listener;
    add(...args);
  });
});
afterEach(() => {
  if (listener) window.removeEventListener('error', listener, true);
  listener = undefined;
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('asks again for a file that was refused before the pass came', async () => {
  let arrive: (response: Response) => void = () => {};
  const refresh = await start(() => new Promise((resolve) => (arrive = resolve)));
  const settled = refresh();
  const { media, failed } = draw(
    `<picture><source srcset="${file('a')} 320w, ${file('b')} 640w"><img src="${file('c')}"></picture>`,
  );
  refuse(media);
  expect(media.getAttribute('src')).toBe(file('c'));
  arrive(pass('p.q'));
  await settled;
  expect(media.getAttribute('src')).toBe(`${file('c')}?ogm_pass=p.q`);
  expect(document.querySelector('source')!.getAttribute('srcset')).toBe(
    `${file('a')}?ogm_pass=p.q 320w, ${file('b')}?ogm_pass=p.q 640w`,
  );
  expect(failed).not.toHaveBeenCalled();
  /* Refused with the pass of now: the file is really missing, and its component hears of it. */
  refuse(media);
  expect(failed).toHaveBeenCalledOnce();
});

it('replaces a pass that ran out', async () => {
  let now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const names = ['old.pass', 'new.pass'];
  const refresh = await start(async () => pass(names.shift()!));
  await refresh();
  const { media, failed } = draw(
    `<video src="${file('a')}?ogm_pass=old.pass" poster="${file('b')}?ogm_pass=old.pass"></video>`,
  );
  now += 60_000;
  refuse(media);
  await vi.waitFor(() => expect(media.getAttribute('src')).toBe(`${file('a')}?ogm_pass=new.pass`));
  expect(media.getAttribute('poster')).toBe(`${file('b')}?ogm_pass=new.pass`);
  expect(failed).not.toHaveBeenCalled();
});

it('stops asking for a new pass when none can be had', async () => {
  let now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let online = true;
  const refresh = await start(async () => {
    if (!online) throw new TypeError('Failed to fetch');
    return pass('old.pass');
  });
  await refresh();
  const { media, failed } = draw(`<img src="${file('a')}?ogm_pass=old.pass">`);
  now += 60_000;
  online = false;
  refuse(media);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(vi.mocked(fetch).mock.calls.length).toBeLessThan(5);
  expect(failed).toHaveBeenCalledOnce();
});

it('leaves a picture alone that shows another file by the time the answer is in', async () => {
  let arrive: (response: Response) => void = () => {};
  const refresh = await start(() => new Promise((resolve) => (arrive = resolve)));
  const settled = refresh();
  const { media, failed } = draw(`<img src="${file('a')}">`);
  refuse(media);
  media.setAttribute('src', '/other.png');
  arrive(new Response(null, { status: 404 }));
  await settled;
  await Promise.resolve();
  expect(media.getAttribute('src')).toBe('/other.png');
  expect(failed).not.toHaveBeenCalled();
});

it('tells the component when there is no pass to be had, and at once about a file of another site', async () => {
  const refresh = await start(async () => new Response(null, { status: 404 }));
  const settled = refresh();
  const refused = draw(`<img src="${file('a')}">`);
  refuse(refused.media);
  expect(refused.failed).not.toHaveBeenCalled();
  await settled;
  await vi.waitFor(() => expect(refused.failed).toHaveBeenCalledOnce());
  const other = draw('<img src="https://elsewhere.example.test/picture.png">');
  refuse(other.media);
  expect(other.failed).toHaveBeenCalledOnce();
});
