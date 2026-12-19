import { vi } from 'vitest';

export function holdExecutorUpload() {
  const defaultFetch = globalThis.fetch;
  let finishUpload!: (response: Response) => void;
  const upload = new Promise<Response>((resolve) => (finishUpload = resolve));
  const uploadStarted = vi.fn();
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/uploads')) {
      uploadStarted();
      return upload;
    }
    return defaultFetch(input, init);
  });
  return { finishUpload, uploadStarted };
}
