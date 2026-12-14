import { useEffect, useRef, useState } from 'react';
import { GlassButton } from '../../components/glass';
import { api, ApiError } from '../../lib/api/client';

type Status = 'sending' | 'asked' | 'error' | 'changed';

export function useMissingMedia(paths: readonly string[]) {
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const requested = useRef(new Set<string>());
  const retries = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const timer of retries.current.values()) clearTimeout(timer);
      retries.current.clear();
    };
  }, []);
  const request = (path: string, attempt = 0) => {
    requested.current.add(path);
    setStatuses((previous) => ({ ...previous, [path]: 'sending' }));
    void api(path, { method: 'POST' }).then(
      () => {
        retries.current.delete(path);
        if (mounted.current) setStatuses((previous) => ({ ...previous, [path]: 'asked' }));
      },
      (error: unknown) => {
        const retryable = !(error instanceof ApiError) || error.status === 429 || error.status >= 500;
        if (retryable && attempt === 0 && mounted.current) {
          retries.current.set(
            path,
            setTimeout(() => {
              retries.current.delete(path);
              request(path, 1);
            }, 2000),
          );
        }
        if (mounted.current)
          setStatuses((previous) => ({
            ...previous,
            [path]: error instanceof ApiError && error.status === 409 ? 'changed' : 'error',
          }));
      },
    );
  };
  const pathKey = JSON.stringify(paths);
  useEffect(() => {
    for (const path of JSON.parse(pathKey) as string[]) if (!requested.current.has(path)) request(path);
  }, [pathKey]);
  return { statuses, retry: request };
}

export function MissingMediaStatus({ status, onRetry }: { status?: Status; onRetry(): void }) {
  return (
    <div role="alert">
      {status === 'asked'
        ? 'Asked the agent for media in the next round.'
        : status === 'sending' || !status
          ? 'No media; asking the agent…'
          : status === 'changed'
            ? 'Review changed or media is still loading.'
            : 'No media; could not reach the agent.'}
      {status === 'error' && (
        <GlassButton size="sm" onClick={onRetry}>
          Retry
        </GlassButton>
      )}
    </div>
  );
}

export function MissingMedia({ path }: { path: string }) {
  const { statuses, retry } = useMissingMedia([path]);
  return <MissingMediaStatus status={statuses[path]} onRetry={() => retry(path)} />;
}
