import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const site = new URL('../', import.meta.url);
const inventory = JSON.parse(readFileSync(new URL('screenshots.json', site), 'utf8')) as {
  images: Record<string, { sha256: string; builds: Record<string, string | null>; historical?: string[] }>;
  other: string[];
};

describe('site screenshot inventory', () => {
  it('lists every capture, so none can go stale unnoticed', () => {
    const shipped = readdirSync(new URL('public/', site), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(png|jpe?g|webp|avif|gif|svg|mp4|webm)$/iu.test(name))
      .map((name) => `public/${name}`);
    const listed = new Set([...Object.keys(inventory.images), ...inventory.other]);
    expect(shipped.filter((file) => !listed.has(file))).toEqual([]);
  });

  it('fails when an image is replaced without recording the build it came from', () => {
    for (const [file, image] of Object.entries(inventory.images)) {
      const bytes = readFileSync(new URL(file, site));
      expect(createHash('sha256').update(bytes).digest('hex'), file).toBe(image.sha256);
    }
  });

  it('exempts only the Dusk Helm appearances already approved for the site', () => {
    const historical = Object.entries(inventory.images).flatMap(([file, image]) =>
      (image.historical ?? []).map((slug) => [file, slug]),
    );
    expect(historical).toEqual(
      [
        'public/factory/canvas/dusk-helm-desktop.jpg',
        'public/factory/canvas/dusk-helm-phone-landscape.jpg',
        'public/factory/canvas/dusk-helm-phone-portrait.jpg',
        'public/factory/canvas/dusk-helm-tablet.jpg',
        'public/step6-desktop-edit.webp',
        'public/step6-phone-edit.webp',
        'public/step6-phone-picks.webp',
      ].map((file) => [file, 'dusk-helm']),
    );
  });
});
