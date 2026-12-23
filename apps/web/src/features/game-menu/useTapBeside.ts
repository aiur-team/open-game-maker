import { useRef, type MouseEvent, type PointerEvent } from 'react';

/** A whole tap on an element beside what it holds. One that began in there, such as selecting text, is not one. */
export function useTapBeside(onTap: (() => void) | undefined) {
  const began = useRef(false);
  return {
    onPointerDown(event: PointerEvent) {
      began.current = event.target === event.currentTarget;
    },
    onClick(event: MouseEvent) {
      if (began.current && event.target === event.currentTarget) onTap?.();
    },
  };
}
