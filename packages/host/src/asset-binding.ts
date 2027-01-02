/** What the API gave a frame to read its build's files with, and when to ask for the next one. */
export type FrameBinding = { token: string; refreshAt: number };

export async function readBinding(response: Response): Promise<FrameBinding | null> {
  if (response.status !== 200) return null;
  const body = (await response.json()) as { binding?: unknown; renewInMs?: unknown };
  return typeof body.binding === 'string' &&
    /^[A-Za-z0-9_-]{1,3072}\.[A-Za-z0-9_-]{43}$/u.test(body.binding) &&
    typeof body.renewInMs === 'number' &&
    Number.isSafeInteger(body.renewInMs) &&
    body.renewInMs >= 0 &&
    body.renewInMs <= 12 * 60 * 60 * 1000
    ? { token: body.binding, refreshAt: performance.now() + body.renewInMs }
    : null;
}
