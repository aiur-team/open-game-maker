import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useEditorKind } from './use-editor-kind';

const script = vi.hoisted(() => ({ fetched: vi.fn() }));
vi.mock('./editor-script', () => {
  script.fetched();
  return {};
});

it('fetches the editor only for a page that edits, or may edit next', async () => {
  const page = renderHook(({ editing, mayEdit }) => useEditorKind(undefined, editing, mayEdit), {
    initialProps: { editing: false, mayEdit: false },
  });
  await new Promise((done) => setTimeout(done, 50));
  expect(script.fetched).not.toHaveBeenCalled();
  page.rerender({ editing: false, mayEdit: true });
  await vi.waitFor(() => expect(script.fetched).toHaveBeenCalledOnce());
});
