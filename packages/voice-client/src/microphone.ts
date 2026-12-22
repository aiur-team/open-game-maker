let stopListening: (() => void) | undefined;

/**
 * The page has one microphone. Whatever starts listening stops whatever was: a call or dictation left running behind it
 * would hear the same words, and a call would send them to its agent as well.
 */
export function takeMicrophone(stop: () => void): void {
  const previous = stopListening;
  stopListening = stop;
  if (previous !== stop) previous?.();
}
