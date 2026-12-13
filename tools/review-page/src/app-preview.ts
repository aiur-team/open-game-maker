import type { Card } from './cards.ts';

export function addAppPreview(card: Card, configuredOrigin: string | undefined, labels: string[]): void {
  if (configuredOrigin === undefined || card.appPreview) return;
  const preview = URL.parse(configuredOrigin);
  if (preview?.protocol !== 'https:' || preview.href !== `${preview.origin}/`) {
    throw new Error('appPreviewOrigin must be an HTTPS origin');
  }

  const link = card.key.startsWith('pack-rounds-') ? card.link : undefined;
  const roundLink = link ? URL.parse(link) : null;
  if (link && roundLink?.origin === preview.origin && !roundLink.username && !roundLink.password) {
    card.appPreview = link;
  } else if (labels.includes('role:ui') || (labels.includes('role:design') && labels.includes('design:approved'))) {
    card.appPreview = preview.href;
  }
}
