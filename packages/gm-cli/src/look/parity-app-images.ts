import sharp from 'sharp';

type Page = Pick<
  Awaited<ReturnType<Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>['newPage']>>,
  'evaluate'
>;
type ImageResponse = { url(): string; body(): Promise<Buffer> };

/** Every picture the app loads must decode. */
export async function checkAppImage(page: Page, response: ImageResponse, errors: Set<string>): Promise<void> {
  const { pathname } = new URL(response.url());
  try {
    const body = await response.body();
    // The browser now and then hands over no bytes for a picture it did load: let the page load it once more.
    if (body.length === 0) {
      if (!(await loadsAgain(page, response.url()))) errors.add(`app image came back empty twice: ${pathname}`);
      return;
    }
    try {
      await sharp(body, { limitInputPixels: 16_777_216 }).raw().toBuffer();
    } catch {
      errors.add(`app image failed to decode: ${pathname}`);
    }
  } catch {
    errors.add(`could not read app image: ${pathname}`);
  }
}

const loadsAgain = (page: Page, url: string): Promise<boolean> =>
  page.evaluate((src) => {
    const image = new Image();
    image.src = src;
    return image.decode().then(
      () => true,
      () => false,
    );
  }, url);
