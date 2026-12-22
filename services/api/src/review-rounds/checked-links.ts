import type { ReviewPlayStatus } from './play-gate.js';

/** The links a round's card may open, and where the check stands behind a link it withholds. */
export function checkedLinks({
  candidatePlay,
  checkedPlay,
  checkPlay,
  candidateSlice,
  checkSlice,
}: {
  candidatePlay: string | null;
  checkedPlay: string | null;
  checkPlay: ReviewPlayStatus | undefined;
  candidateSlice: string | null;
  checkSlice: ReviewPlayStatus | undefined;
}) {
  const sliceUrl = checkSlice?.state === 'pass' ? candidateSlice : null;
  const withheld = [
    ...(candidatePlay && !checkedPlay ? [checkPlay?.state] : []),
    ...(candidateSlice && !sliceUrl ? [checkSlice?.state] : []),
  ];
  /* One running check outweighs one that failed. */
  const state = (['checking', 'fail'] as const).find((known) => withheld.includes(known)) ?? 'unchecked';
  return {
    playUrl: checkedPlay,
    sliceUrl,
    playUnchecked: withheld.length > 0,
    playCheck: withheld.length ? state : null,
  };
}
