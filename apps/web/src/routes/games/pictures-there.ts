let shown = () => {};

/** Settles once the first list of games has its pictures, so the line is free for what is likely opened next. */
export const picturesThere = new Promise<void>((resolve) => {
  shown = resolve;
});
export const picturesShown = () => shown();
