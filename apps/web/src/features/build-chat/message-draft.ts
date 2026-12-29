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
    const key = `ogm-message-draft:${draft}`;
    const kept = read(key);
    if (kept && !element.value) element.value = kept;
    const keep = () => write(key, element.value);
    // The box clears itself once a message has gone, even if its window has closed meanwhile.
    const clear = element.clear.bind(element);
    element.clear = () => {
      if (read(key) === element.value) write(key, '');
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

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch {
    // A browser that refuses storage keeps nothing.
  }
}
