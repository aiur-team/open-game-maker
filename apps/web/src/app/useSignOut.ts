import { useState } from 'react';

import { resetChatAssetDrafts } from '../features/build-chat/asset-draft';
import { resetReviewDrafts } from '../features/commands-inbox/drafts';
import { signOut } from '../lib/api/auth';

/** Signs out together with every draft that must not meet the next account. */
export function useSignOut(onFailed: () => void) {
  const [signingOut, setSigningOut] = useState(false);
  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      resetChatAssetDrafts();
      resetReviewDrafts();
    } catch {
      onFailed();
      setSigningOut(false);
    }
  };
  return { signingOut, handleSignOut };
}
