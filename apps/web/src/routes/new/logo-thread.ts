import { useKept } from '../../features/scope-chat/wizard-memory';
import type { LogoImage } from './logo-response';

export type ImageChoice = { requestId: string; index: number };
export type Request = {
  id: number;
  requestKey: string;
  messages: string[];
  text?: string;
  image?: LogoImage;
  /** A refresh dropped this message's photo, so it cannot be sent again. */
  photoDropped?: boolean;
  /** The image on screen when this message was sent, which it edits, and a background's logo layer. */
  base?: ImageChoice;
  logo?: ImageChoice;
  refresh?: boolean;
};
/** A tapped thumbnail shows until a newer image arrives (`ready` counts the finished images when it was tapped). */
type Pick = ImageChoice & { explicit: boolean; ready?: number };
type Thread = {
  key: string;
  requests: Request[];
  pick?: Pick;
  confirmed?: { turnId: number; index?: number; fallbackRequestIds: string[] };
};

function newThread(key: string): Thread {
  return { key, requests: [newDefaultRequest()] };
}

export function newDefaultRequest(): Request {
  return { id: 0, requestKey: crypto.randomUUID(), messages: [] };
}

/** One photo could fill the tab's storage, so a kept message only says that it had one. */
const withoutImages = (thread: Thread): Thread => ({
  ...thread,
  requests: thread.requests.map(({ image, ...request }) => (image ? { ...request, photoDropped: true } : request)),
});

/** One tab's messages, pick and confirmation, kept through a refresh. Another title or look (`key`) starts over. */
export function useLogoThread(tab: string, key: string) {
  const [saved, setThread] = useKept(tab, () => newThread(key), withoutImages);
  const thread = saved.key === key ? saved : newThread(key);
  if (saved !== thread) setThread(thread);
  return [thread, setThread] as const;
}
