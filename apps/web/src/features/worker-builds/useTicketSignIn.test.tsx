import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { useTicketSignIn } from './useTicketSignIn';

afterEach(cleanup);

const missing = new ApiError(401, { error: 'fresh_sign_in_required' });

// The editor's chat panel is not unmounted when it closes. Someone who cancelled the step, or lost the sign-in in
// between, would otherwise find only an error line there and no way to confirm.
it('asks again when a closed chat is opened again', () => {
  const chat = renderHook(
    ({ open }) => useTicketSignIn('creator', open ? '/task' : '', { read: false, error: open ? missing : null }, true),
    { initialProps: { open: true } },
  );
  const confirmation = () => chat.result.current.confirmation;
  expect(confirmation().confirming).toBe(true);
  act(() => confirmation().finish(false));
  chat.rerender({ open: true });
  expect(confirmation().confirming).toBe(false);

  chat.rerender({ open: false });
  chat.rerender({ open: true });
  expect(confirmation().confirming).toBe(true);
});
