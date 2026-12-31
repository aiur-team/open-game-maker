/**
 * Listens to a composer's presses and clicks ahead of its own buttons. `press` says whether the press starts dictation:
 * the row changes under that finger at once. While the page scrolls, a browser gives such a touch its click after all,
 * on the button that is now there, which would close the dictation it started. That click goes nowhere.
 */
export function listenToPresses(
  element: HTMLElement,
  press: (event: PointerEvent) => boolean,
  click: (event: MouseEvent) => void,
): () => void {
  /* Every press comes through here, so a click with none since belongs to the last one. */
  let started = false;
  const onPress = (event: PointerEvent) => {
    started = press(event);
  };
  const onClick = (event: MouseEvent) => {
    /* A click without a pointer, from a key or a script, has no detail. */
    if (!started || event.detail === 0) return click(event);
    started = false;
    event.preventDefault();
    event.stopPropagation();
  };
  element.addEventListener('pointerdown', onPress, true);
  element.addEventListener('click', onClick, true);
  return () => {
    element.removeEventListener('pointerdown', onPress, true);
    element.removeEventListener('click', onClick, true);
  };
}
