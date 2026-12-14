import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NameForm } from './NameForm';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('saves the entered name and refreshes account and games', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ name: 'Finn' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <NameForm />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Finn' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/me/name',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ name: 'Finn' }) }),
    ),
  );
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games'] }));
});

it('keeps the name stable while saving and explains an email-shaped name refusal', async () => {
  let respond!: (value: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NameForm />
    </QueryClientProvider>,
  );
  const input = screen.getByLabelText('Name');
  fireEvent.change(input, { target: { value: 'person@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(input).toHaveAttribute('readonly');
  respond(
    new Response(JSON.stringify({ error: 'name_matches_email' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a name that is not your email address.');
  expect(input).not.toHaveAttribute('readonly');
});
