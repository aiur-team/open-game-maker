import sharp from 'sharp';

/** The design, the app and the difference side by side; the difference is black where the two are the same. */
export async function paritySheet(design: Buffer, app: Buffer, width: number, height: number): Promise<Buffer> {
  const label = (text: string, column: number) => `<text x="${width * column + 8}" y="21">${text}</text>`;
  const labels = Buffer.from(
    `<svg width="${width * 3}" height="30"><rect width="100%" height="100%" fill="#111"/><g fill="white" font-family="sans-serif" font-size="16">${label('Design', 0)}${label('App', 1)}${label('Difference', 2)}</g></svg>`,
  );
  const difference = await sharp(design)
    .composite([{ input: app, blend: 'difference' }])
    .removeAlpha()
    .png()
    .toBuffer();
  return sharp({ create: { width: width * 3, height: height + 30, channels: 3, background: '#000' } })
    .composite([
      { input: labels, left: 0, top: 0 },
      { input: design, left: 0, top: 30 },
      { input: app, left: width, top: 30 },
      { input: difference, left: width * 2, top: 30 },
    ])
    .png()
    .toBuffer();
}
