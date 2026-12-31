import { createContext, useContext, useEffect, type RefObject } from 'react';

/** Which half-written message a message box holds, where closing its window must not lose it (#3972). */
export const MessageDraft = createContext<string | undefined>(undefined);

type MessageBox = HTMLElement & { value: string; clear(): void };

/** Keeps the box's text for this tab, through closing the window and reloading the page, until it is sent. */
export function useKeptMessage(box: RefObject<HTMLElement | null>) {
  const draft = useContext(MessageDraft);
  useEffect(() => {
    const element = box.current as MessageBox | null;
    if (!element || !draft) return;
    const kept = readMessage(draft);
    if (kept && !element.value) element.value = kept;
    const keep = () => keepMessage(draft, element.value);
    // The box clears itself once a message has gone, even if its window has closed meanwhile.
    const clear = element.clear.bind(element);
    element.clear = () => {
      if (readMessage(draft) === element.value) keepMessage(draft, '');
      clear();
    };
    element.addEventListener('input', keep);
    window.addEventListener('pagehide', keep);
    return () => {
      keep();
      element.removeEventListener('input', keep);
      window.removeEventListener('pagehide', keep);
    };
  }, [box, draft]);
}

const keyOf = (draft: string) => `ogm-message-draft:${draft}`;

export function readMessage(draft: string): string | null {
  try {
    return sessionStorage.getItem(keyOf(draft));
  } catch {
    return null;
  }
}

export function keepMessage(draft: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(keyOf(draft), text);
    else sessionStorage.removeItem(keyOf(draft));
  } catch {
    // A browser that refuses storage keeps nothing.
  }
}
