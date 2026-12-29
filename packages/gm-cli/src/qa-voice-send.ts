type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

/** Ticket chat sends through the ticket conversation, or through the job's chat when Activity lists the job (#3303). */
export const ticketChatPaths = (gameId: string, ticket: string, jobId: string): string[] => [
  `/api/v1/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/conversation`,
  `/api/v1/jobs/${encodeURIComponent(jobId)}/chat`,
];

// What the chat showed after a failed send.
async function shownError(container: Locator): Promise<string> {
  const alert = container.locator('[role="alert"]');
  if (!(await alert.count().catch(() => 0))) return '';
  return (
    await alert
      .first()
      .innerText()
      .catch(() => '')
  ).trim();
}

/**
 * Adds what the chat showed and what the voice service sent to a step that timed out. Voice that stops by itself takes
 * its buttons away, so the timeout alone names a hidden button and never the cause.
 */
export async function withVoiceSaid(
  error: unknown,
  container: Locator,
  sockets: readonly (readonly string[] | undefined)[],
): Promise<unknown> {
  if (!(error instanceof Error) || error.name !== 'TimeoutError') return error;
  const shown = await shownError(container);
  const codes = sockets.flatMap((frames = []) =>
    frames.flatMap((raw) => {
      try {
        const frame = JSON.parse(raw) as { type?: unknown; code?: unknown } | null;
        return frame?.type === 'error' ? [String(frame.code)] : [];
      } catch {
        return [];
      }
    }),
  );
  const chat = shown ? `"${shown}"` : 'no error';
  const service = codes.length ? `errors: ${codes.join(', ')}` : 'no error';
  return new Error(`${error.message}\nthe chat showed ${chat}; the voice service sent ${service}`, { cause: error });
}

/**
 * Taps Send and returns the first POST to any of `paths`. A failed send names its status and body, or what the chat
 * showed, rather than only a response timeout (#3303: a 500 was reported as a 30 s timeout).
 */
export async function sendDictation(
  page: Page,
  container: Locator,
  send: Locator,
  paths: readonly string[],
  wait: number,
) {
  const [response] = await Promise.all([
    page
      .waitForResponse((item) => paths.includes(new URL(item.url()).pathname) && item.request().method() === 'POST', {
        timeout: wait,
      })
      .catch(async (error: unknown) => {
        const shown = await shownError(container);
        throw new Error(`no send reached ${paths.join(' or ')}${shown ? `; the chat showed "${shown}"` : ''}`, {
          cause: error,
        });
      }),
    send.tap({ timeout: 20_000 }),
  ]);
  if (!response.ok()) {
    const body = (await response.text().catch(() => '')).slice(0, 300);
    const path = new URL(response.url()).pathname;
    throw new Error(`the dictated message send to ${path} answered ${response.status()}${body ? `: ${body}` : ''}`);
  }
  return response;
}
