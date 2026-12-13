import { useEffect, useState } from 'react';

import { getRepoVisibilityDefault, REPO_VISIBILITY_KEY, setRepoVisibilityDefault } from '../../lib/api/auth';

export function useRepoVisibilityPreference() {
  const [visibility, setVisibility] = useState(getRepoVisibilityDefault);
  const [visibilityError, setVisibilityError] = useState<string>();

  useEffect(() => {
    const syncVisibility = (event: StorageEvent) => {
      if (event.key === REPO_VISIBILITY_KEY || event.key === null) setVisibility(getRepoVisibilityDefault());
    };
    window.addEventListener('storage', syncVisibility);
    setVisibility(getRepoVisibilityDefault());
    return () => window.removeEventListener('storage', syncVisibility);
  }, []);

  function chooseVisibility(value: string) {
    if (value !== 'public' && value !== 'private') return;
    try {
      setRepoVisibilityDefault(value);
      setVisibility(value);
      setVisibilityError(undefined);
    } catch {
      setVisibilityError('Could not save the default game visibility.');
    }
  }

  return { visibility, chooseVisibility, visibilityError };
}
