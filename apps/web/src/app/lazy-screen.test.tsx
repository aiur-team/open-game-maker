import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { lazyScreen } from './lazy-screen';
import { ScreenErrorBoundary } from './ScreenErrorBoundary';

vi.mock('../features/bug-report', () => ({ captureError: vi.fn() }));

type Screens = { Admin: (props: { who: string }) => React.ReactElement };
const screens: Screens = { Admin: ({ who }) => <h1>Admin for {who}</h1> };

function script() {
  let arrive!: () => void;
  let fail!: (error: Error) => void;
  const load = vi.fn(
    () =>
      new Promise<Screens>((resolve, reject) => {
        arrive = () => resolve(screens);
        fail = reject;
      }),
  );
  return { load, arrive: () => act(async () => arrive()), fail: () => act(async () => fail(new Error('gone'))) };
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (element: React.ReactElement) =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: '/', element: <ScreenErrorBoundary>{element}</ScreenErrorBoundary> }])}
    />,
  );

it('asks for the script when the screen opens, shows the loading line until it is there, and asks only once', async () => {
  const { load, arrive } = script();
  const Admin = lazyScreen(load, 'Admin');
  expect(load).not.toHaveBeenCalled();

  open(<Admin who="Kit" />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  await arrive();
  expect(screen.getByRole('heading', { name: 'Admin for Kit' })).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();

  cleanup();
  // The second time it is there at once, without a frame of the loading line.
  open(<Admin who="Ari" />);
  expect(screen.getByRole('heading', { name: 'Admin for Ari' })).toBeVisible();
  expect(load).toHaveBeenCalledOnce();
});

it('keeps the loading line while the page opens again in a new version', async () => {
  const { load, fail } = script();
  const reload = vi.fn(async () => true);
  const Admin = lazyScreen(load, 'Admin', undefined, reload);
  open(<Admin who="Kit" />);
  await fail();
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  expect(screen.queryByText('Something went wrong.')).toBeNull();
});

it('says so when the script fails for another reason, and Try again fetches it anew', async () => {
  const { load, arrive, fail } = script();
  const Admin = lazyScreen(load, 'Admin', undefined, async () => false);
  open(<Admin who="Kim" />);
  await fail();
  expect(screen.getByText('Something went wrong.')).toBeVisible();

  await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
  expect(load).toHaveBeenCalledTimes(2);
  await arrive();
  expect(screen.getByRole('heading', { name: 'Admin for Kim' })).toBeVisible();
});
