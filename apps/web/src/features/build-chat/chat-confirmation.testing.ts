import type { AiurComposer } from '@aiur/conversation';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, vi } from 'vitest';

export const owner = { id: 'creator', email: 'owner@example.test' };
const session = { data: { user: owner, session: { id: 'session' } } };

type Request = { path: string; method: string; body: unknown; refused: boolean };

export const server = {
  /** The session's sign-in proof. Without it the API refuses every agent route, reads included. */
  proof: false,
  requests: [] as Request[],
  /** Times the app left the chat for the sign-in page. */
  signInPage: 0,
};

window.addEventListener('ogm:fresh-sign-in-required', () => (server.signInPage += 1));

/** For `vi.mock('…/lib/api/auth')`: the code from the email gives the same session its proof back. */
export const auth = {
  useSession: () => session,
  authClient: {
    getSession: async () => ({ data: session.data, error: null }),
    signIn: {
      magicLink: async () => ({ data: { status: true }, error: null }),
      emailOtp: async () => {
        server.proof = true;
        return { data: { user: owner, confirmed: true }, error: null };
      },
    },
  },
};

export function stubApi(answer: (request: Request) => unknown, { proof }: { proof: boolean }) {
  Object.assign(server, { proof, requests: [], signInPage: 0 });
  stubMicrophone();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    const request = {
      path: `${url.pathname.replace('/api/v1', '')}${url.search}`,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body,
      refused: !server.proof,
    };
    server.requests.push(request);
    const [status, body] = request.refused ? [401, { error: 'fresh_sign_in_required' }] : [200, answer(request)];
    return Response.json(body ?? {}, { status, headers: { 'x-ogm-user-id': owner.id } });
  });
}

export function posts(path: string) {
  return server.requests.filter((request) => request.method === 'POST' && request.path === path);
}

export function chatComposer() {
  return document.querySelector<AiurComposer>('aiur-composer')!;
}

export async function attachImage() {
  const file = new File(['png'], 'shot.png', { type: 'image/png' });
  fireEvent.change(chatComposer().shadowRoot!.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(chatComposer().attachments).toHaveLength(1));
  return file;
}

/** The step locks the composer, so its draft is read from the element rather than by role. */
export function draftText() {
  return chatComposer().shadowRoot!.querySelector('textarea')!.value;
}

export const signInStep = () => screen.queryByRole('group', { name: 'Confirm your sign-in' });

export async function confirmSignIn(button: 'Confirm and send' | 'Confirm') {
  fireEvent.click(await screen.findByRole('button', { name: 'Send sign-in code' }));
  fireEvent.change(await screen.findByLabelText('Enter code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: button }));
}

/** A microphone the browser allows, so dictation gets as far as asking the API for its token. Stub it before render. */
export function stubMicrophone() {
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      close = async () => {};
    },
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => new Promise(() => {}) },
  });
}

export function tapMicrophone() {
  fireEvent.click(chatComposer().shadowRoot!.querySelector('[part="mic"]')!);
}
