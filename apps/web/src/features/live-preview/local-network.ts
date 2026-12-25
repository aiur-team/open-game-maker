/// <reference types="vite/client" />

import { useEffect, useState } from 'react';

const TIMEOUT_MS = 5_000;
const ANSWER_MS = 1_000;

/** The first one with the words of Chrome 159's own question. Its switch stands behind the icon left of the address. */
export const LOCAL_NETWORK_WORDS = {
  prompt: 'If your browser asks to access other devices on your local network, choose Allow.',
  denied: 'Your browser blocks your local network. Allow it left of the address.',
};
type LocalNetwork = keyof typeof LOCAL_NETWORK_WORDS;

/**
 * Whether Chrome holds a game back because the games host has a private address here, as on a computer in the same
 * private network (#3901). Chrome then asks its user first. Until he answers, every request waits; after Block every
 * one is refused. The page never hears why.
 *
 * The permission alone doesn't tell: everybody who was never asked has `prompt`. So two small requests say which kind
 * of address they expect, and Chrome refuses a wrong guess at once, without a question. A public address answers the
 * first one. A server that is off refuses the second one too, so only an open question lets it wait. After Block, a
 * server that is off looks the same, but the words are still true.
 *
 * `onAnswer` runs once the user has answered such a question or changed his mind. `onRefused` runs when a question is
 * still possible: from then on, one more request to the games host could bring it up again.
 */
export async function localNetworkQuestion(
  onAnswer?: () => void,
  onRefused?: () => void,
): Promise<LocalNetwork | undefined> {
  const games = import.meta.env.VITE_GAMES_ORIGIN as string | undefined;
  /* A browser that never asks doesn't know this option, and there is no question on this computer itself (tests). */
  if (!('targetAddressSpace' in Request.prototype) || !games || games.includes('//127.0.0.1')) return undefined;
  /* An isolated page may not read other sites. */
  if (globalThis.crossOriginIsolated || navigator.onLine === false) return undefined;
  /* Never `local-network-access`: older versions crash on that name. This one they only refuse. */
  const name = 'local-network' as PermissionName;
  const permission = await navigator.permissions?.query({ name }).catch(() => undefined);
  /* Read again each time: he can answer at any moment. */
  const state = () => permission?.state;
  if (!permission || state() === 'granted') return undefined;
  const expect = (targetAddressSpace: 'public' | 'local', ms: number) =>
    fetch(new URL('/healthz', games), {
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(ms),
      targetAddressSpace,
    } as RequestInit).then(
      () => 'answered',
      (error: unknown) => (error instanceof TypeError ? 'refused' : 'waiting'),
    );
  if ((await expect('public', TIMEOUT_MS)) !== 'refused') return undefined;
  onRefused?.();
  const asks = state() === 'prompt' && (await expect('local', ANSWER_MS)) === 'waiting';
  const question = state();
  if (question !== 'denied' && !(question === 'prompt' && asks)) return undefined;
  if (onAnswer) permission.addEventListener('change', onAnswer, { once: true });
  return question;
}

/** The sentence for a player whose game has kept him waiting for some time, for as long as it is true. */
export function useLocalNetworkWords(waiting: boolean, patienceMs = 3_000): string | undefined {
  const [question, setQuestion] = useState<LocalNetwork>();
  useEffect(() => {
    if (!waiting) return;
    let current = true;
    const look = async () => {
      const next = await localNetworkQuestion(() => void (current && look()));
      if (current) setQuestion(next);
    };
    const timer = setTimeout(() => void look(), patienceMs);
    return () => {
      current = false;
      clearTimeout(timer);
      setQuestion(undefined);
    };
  }, [waiting, patienceMs]);
  return waiting && question ? LOCAL_NETWORK_WORDS[question] : undefined;
}
