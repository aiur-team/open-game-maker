import { useEffect, useState } from 'react';

/** What a search field holds, and what to look for once the typing stops. */
export function useSearchText() {
  const [value, onChange] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(value), 250);
    return () => window.clearTimeout(timer);
  }, [value]);
  return { query, field: { value, onChange } };
}

/**
 * The browser's own search, or the one that its screen shows above it. The game's own list (ABAllowlist) has no search
 * field, so a search left in "All assets" must not thin it out.
 */
export function useBrowserSearch(screenQuery: string | undefined, ownList: boolean) {
  const { query, field } = useSearchText();
  if (screenQuery !== undefined) return { query: screenQuery };
  return ownList ? { query: '' } : { query, field };
}
