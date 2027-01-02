import { EDITOR_PICTURE_MAX_CHARS, EDITOR_PICTURE_SIDE } from '@ogm/contracts/bridge-editor';

import { createReportPicture, reportFrames } from '../saves/report-frame-now.js';
import { encodeReportFrame } from '../saves/report-frame-encoding.js';
import { snapshotReportFrame } from '../saves/thumbnail.js';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

/** A picture for a chat does not stop the game: the player goes on, whatever the encoder can do. */
const holdsNothing = () => () => {};

/** The picture at this size at most, as a WebP that fits in one message of the bridge. */
async function encoded(frame: ImageBitmap, side: number): Promise<string | undefined> {
  const scale = Math.min(1, side / Math.max(frame.width, frame.height));
  const small = await createImageBitmap(frame, {
    resizeWidth: Math.max(1, Math.round(frame.width * scale)),
    resizeHeight: Math.max(1, Math.round(frame.height * scale)),
    resizeQuality: 'high',
  });
  try {
    const image = (await encodeReportFrame(small, holdsNothing))?.image;
    return image && image.length <= EDITOR_PICTURE_MAX_CHARS ? image : undefined;
  } finally {
    small.close();
  }
}

type PictureOptions = {
  ownLoop: boolean;
  /** Pictures of this game may be taken. */
  pictures: boolean;
  inRoom: () => boolean;
  send: SendEnvelope;
};

async function take<D, S>(active: RuntimeImpl<D, S>, options: PictureOptions): Promise<string | undefined> {
  if (!options.pictures || options.inRoom()) return undefined;
  const picture = createReportPicture(reportFrames(active, options.ownLoop), () => snapshotReportFrame(true));
  try {
    const frame = (await picture.take())?.image;
    /* A very busy picture is too long at full size. */
    return frame && ((await encoded(frame, EDITOR_PICTURE_SIDE)) ?? (await encoded(frame, EDITOR_PICTURE_SIDE / 2)));
  } finally {
    picture.release();
  }
}

/** Answers the editor with the game as its next frame draws it, also while it stands still (#4444). */
export function answerPicture<D, S>(active: RuntimeImpl<D, S>, id: string, options: PictureOptions): void {
  void take(active, options)
    .catch(() => undefined)
    /* Others may have come in while it was made. */
    .then((image) => options.send('editor.pictured', image && !options.inRoom() ? { image } : {}, id))
    .catch(() => {
      /* A closed bridge takes no late picture. */
    });
}
