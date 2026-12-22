import type { CreateReport } from '@ogm/contracts';
import { REPORT_CAPTURE_MAX_DIMENSION } from '@ogm/contracts';
import sharp from 'sharp';

const PREFIX = 'data:image/webp;base64,';

/** A picture from a browser that can't encode WebP arrives as JPEG under the WebP type (#3977); store what it says. */
async function toWebp(image: string): Promise<string> {
  const bytes = Buffer.from(image.slice(PREFIX.length), 'base64');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return image;
  try {
    const webp = await sharp(bytes, { limitInputPixels: REPORT_CAPTURE_MAX_DIMENSION ** 2 })
      .webp({ quality: 80 })
      .toBuffer();
    return `${PREFIX}${webp.toString('base64')}`;
  } catch {
    // An unreadable picture must not cost the player the report.
    return image;
  }
}

export async function withWebpPictures(report: CreateReport): Promise<CreateReport> {
  const captures = [];
  for (const capture of report.captures ?? []) captures.push({ ...capture, image: await toWebp(capture.image) });
  return {
    ...report,
    ...(report.screenshot ? { screenshot: await toWebp(report.screenshot) } : {}),
    ...(report.captures ? { captures } : {}),
  };
}
