import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { EDITOR_PICTURE_SIDE } from '@ogm/contracts/bridge-editor';

import type { ContextChip } from '../../build-chat/context-draft';
import { pictureOf } from '../canvas-view';
import type { GameFrameController } from '../frame';
import { useOpenMap } from '../map/open-map';
import { usePointing, type Point } from '../point/point-store';

/** What the file is called in the chat and in the worker's ticket; the chat's agent knows it by this name too. */
const PICTURE_NAME = 'game-view.webp';
/** A message waits this long for its picture and no longer. */
const PICTURE_MS = 700;
type Mark = { no: number; x: number; y: number };

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const blobOf = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.8));

/** A spot pointed at, as the dot and number the editor shows there: a place is no use without where it is. */
function drawMarks(context: CanvasRenderingContext2D, marks: readonly Mark[], { width, height }: HTMLCanvasElement) {
  const size = Math.max(9, Math.round(Math.max(width, height) / 55));
  context.font = `800 ${Math.round(size * 1.2)}px sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { no, x, y } of marks) {
    context.fillStyle = token('--ogm-role-working');
    context.beginPath();
    context.arc(x * width, y * height, size, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = token('--ogm-ink-dark');
    context.fillText(String(no), x * width, y * height);
  }
}

/** The picture at most 768 pixels long, with the marks in it. */
async function drawn(source: HTMLCanvasElement | ImageBitmap, marks: readonly Mark[]): Promise<Blob | undefined> {
  const scale = Math.min(1, EDITOR_PICTURE_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  const context = canvas.getContext('2d');
  if (!context || !canvas.width || !canvas.height) return undefined;
  /* A map is see-through where nothing lies. */
  context.fillStyle = token('--ogm-ground-night-2');
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  drawMarks(context, marks, canvas);
  const webp = await blobOf(canvas, 'image/webp');
  /* Safari makes no WebP and answers with a large PNG. The server reads what is in the file. */
  return (webp?.type === 'image/webp' ? webp : await blobOf(canvas, 'image/jpeg')) ?? undefined;
}

/** The open map as it is drawn now. A spot on it was kept as a place in the game's picture, which lies elsewhere. */
function mapPicture(canvas: HTMLCanvasElement, marks: readonly Mark[], stage: HTMLElement | null | undefined) {
  const picture = pictureOf(stage);
  const map = canvas.getBoundingClientRect();
  return drawn(
    canvas,
    !picture || !map.width || !map.height
      ? []
      : marks.map(({ no, x, y }) => ({
          no,
          x: (picture.left + x * picture.width - map.left) / map.width,
          y: (picture.top + y * picture.height - map.top) / map.height,
        })),
  );
}

async function gamePicture(frame: GameFrameController | undefined, marks: readonly Mark[]): Promise<Blob | undefined> {
  const image = await frame?.picture?.();
  if (!image) return undefined;
  const bytes = Uint8Array.from(atob(image.slice(image.indexOf(',') + 1)), (char) => char.charCodeAt(0));
  const blob = new Blob([bytes], { type: 'image/webp' });
  if (!marks.length) return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    return await drawn(bitmap, marks);
  } finally {
    bitmap.close();
  }
}

const marksOf = (points: readonly Point[]): Mark[] =>
  points.flatMap((point, index) =>
    'spot' in point ? [{ no: index + 1, x: point.screen[0], y: point.screen[1] }] : [],
  );

/** What is on the canvas now: the open map, else the game. Nothing after 700 ms, or where it cannot be had. */
export function takePicture(
  frame: GameFrameController | undefined,
  stage: HTMLElement | null | undefined,
  points: readonly Point[] = [],
): Promise<File | undefined> {
  const { map } = useOpenMap.getState();
  const marks = marksOf(points);
  const taken = (map ? mapPicture(map.canvas, marks, stage) : gamePicture(frame, marks))
    .then((blob) => blob && new File([blob], PICTURE_NAME, { type: blob.type }))
    /* An older, busy or reloading game, or a map with a picture from elsewhere. The message goes without. */
    .catch(() => undefined);
  return Promise.race([taken, new Promise<undefined>((resolve) => setTimeout(resolve, PICTURE_MS))]);
}

/**
 * The picture that goes with a message about this subject, and its chip (#4444). The chip shows one from when the subject
 * came up, which stays on this page; the message takes a new one as it is sent. A room has other people in it: no picture.
 */
export function useGamePicture(
  frame: GameFrameController | undefined,
  stage: HTMLElement | null | undefined,
  subject: string | undefined,
): { chip?: ContextChip; take?: () => Promise<File | undefined> } {
  const inRoom = Boolean(useSearchParams()[0].get('room')?.trim());
  const isMap = useOpenMap((open) => open.map !== undefined);
  const source = isMap ? 'map' : frame?.supports?.('picture') ? 'game' : undefined;
  const from = inRoom || subject === undefined ? undefined : source;
  const [seen, setSeen] = useState<{ from: string; subject?: string; url?: string }>();
  const current = seen?.from === from ? seen : undefined;
  /* Where there was none to have, another subject asks again. */
  const isSeen = current !== undefined && (current.url !== undefined || current.subject === subject);
  useEffect(() => {
    if (!from) return setSeen(undefined);
    if (isSeen) return;
    let isHere = true;
    void takePicture(frame, stage).then((file) => {
      if (isHere) setSeen({ from, subject, url: file && URL.createObjectURL(file) });
    });
    return () => void (isHere = false);
  }, [from, subject, isSeen, frame, stage]);
  const url = seen?.url;
  useEffect(() => (url === undefined ? undefined : () => URL.revokeObjectURL(url)), [url]);
  /* Where the game was pointed at is read at the press too: sending clears it. */
  const take = useCallback(() => takePicture(frame, stage, usePointing.getState().points), [frame, stage]);
  if (!from || (isSeen && !current.url)) return {};
  return { chip: { part: 'picture', label: 'Picture', image: current?.url, state: 'picture' }, take };
}
