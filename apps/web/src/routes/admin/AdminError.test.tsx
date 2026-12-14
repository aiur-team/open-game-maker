import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { AdminError } from './AdminError';

describe('admin error state', () => {
  it('asks for a fresh sign-in when any request needs proof', () => {
    window.history.replaceState(null, '', '/admin/users?tab=all#list');
    render(<AdminError errors={[new ApiError(403, {}), new ApiError(401, { error: 'fresh_sign_in_required' })]} />);
    expect(screen.getByText('Sign in again')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in again' }).getAttribute('href')).toBe(
      '/signin?next=%2Fadmin%2Fusers%3Ftab%3Dall%23list&reauth=1',
    );
    window.history.replaceState(null, '', '/');
    expect(screen.queryByText('Not allowed')).toBeNull();
  });

  it('retains the access-denied state for other errors', () => {
    render(<AdminError errors={[new ApiError(403, { error: 'fresh_sign_in_required' })]} />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
  });
});
