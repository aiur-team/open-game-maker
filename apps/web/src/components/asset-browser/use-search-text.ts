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
