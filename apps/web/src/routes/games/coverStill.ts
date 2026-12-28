import { playedTrailer } from './trailerVideo';

// The real cover goes back to its tile as soon as another game is picked. The outgoing panel keeps this still of it,
// so the art on screen never empties while the panel fades.
export function holdCoverStill(layer: HTMLElement, host: HTMLElement, trailerUrl?: string | null): void {
  const still = host.cloneNode(true) as HTMLElement;
  still.dataset.coverStill = '';
  still.querySelectorAll('button').forEach((button) => button.remove());
  const images = host.querySelectorAll('img');
  still.querySelectorAll('img').forEach((image, index) => {
    /* A lazy copy can paint a frame late, which would be the blank this exists to prevent. */
    image.setAttribute('loading', 'eager');
    /* Pin the file on screen: the cover is already sized as a card again and could pick one not yet loaded. */
    const current = images[index]!.currentSrc;
    if (!current) return;
    image
      .closest('picture')
      ?.querySelectorAll('source')
      .forEach((source) => source.remove());
    image.removeAttribute('srcset');
    image.removeAttribute('sizes');
    image.src = current;
  });
  const canvases = host.querySelectorAll('canvas');
  still
    .querySelectorAll('canvas')
    .forEach((canvas, index) => canvas.getContext('2d')?.drawImage(canvases[index]!, 0, 0));
  const video = trailerUrl ? playedTrailer(trailerUrl) : undefined;
  if (video) {
    const frame = document.createElement('canvas');
    /* is-held lays the frame over the cover, where the trailer was. */
    frame.className = 'game-cover-image is-held';
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext('2d')?.drawImage(video, 0, 0);
    still.append(frame);
  }
  layer.querySelector('[data-cover-slot]')?.append(still);
}
