import { ApiError } from '../../lib/api/client';

export function FreshSignIn() {
  const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const params = new URLSearchParams({ next, reauth: '1' });
  return (
    <p className="admin-state">
      <a href={`/signin?${params}`}>Sign in again</a>
    </p>
  );
}

export function needsFreshSignIn(error: unknown): boolean {
  return hasAdminError(error, 401, 'fresh_sign_in_required');
}

export function adminAccountChanged(error: unknown): boolean {
  return hasAdminError(error, 409, 'admin_account_changed');
}

export function hasAdminError(error: unknown, status: number, code: string): boolean {
  return (
    error instanceof ApiError &&
    error.status === status &&
    typeof error.body === 'object' &&
    error.body !== null &&
    'error' in error.body &&
    error.body.error === code
  );
}

export function isTransientAdminError(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429;
}

export function AdminError({ errors }: { errors: unknown[] }) {
  if (errors.some(adminAccountChanged)) return <p role="alert">Your account changed. Reload this page to continue.</p>;
  const needsSignIn = errors.some(needsFreshSignIn);
  return needsSignIn ? <FreshSignIn /> : <p className="admin-state">Not allowed</p>;
}
