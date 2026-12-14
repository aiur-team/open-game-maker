import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GlassButton, GlassInput } from '../../components/glass/Glass';
import { GlassField } from '../../components/glass/GlassForms';
import { api, ApiError } from '../../lib/api/client';

/** Save the account name, with the words to show when the server refuses it. */
export function useSaveName() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const queryClient = useQueryClient();
  async function save(name: string): Promise<boolean> {
    setPending(true);
    setError('');
    try {
      await api('/me/name', { method: 'PATCH', json: { name } });
      await queryClient.invalidateQueries({ queryKey: ['account-capability'] });
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      return true;
    } catch (reason) {
      setError(
        reason instanceof ApiError &&
          reason.status === 400 &&
          typeof reason.body === 'object' &&
          reason.body !== null &&
          'error' in reason.body &&
          reason.body.error === 'name_matches_email'
          ? 'Choose a name that is not your email address.'
          : 'Could not save your name. Try again.',
      );
      return false;
    } finally {
      setPending(false);
    }
  }
  return { save, pending, error };
}

export function NameForm({ initialName = '', onSaved }: { initialName?: string; onSaved?(): void }) {
  const [name, setName] = useState(initialName);
  const { save, pending, error } = useSaveName();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save(name).then((saved) => saved && onSaved?.());
      }}
    >
      <GlassField id="account-name" label="Name">
        <GlassInput
          id="account-name"
          autoComplete="name"
          required
          readOnly={pending}
          maxLength={40}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </GlassField>
      <GlassButton tone="go" type="submit" disabled={pending || !name.trim()}>
        Save
      </GlassButton>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
