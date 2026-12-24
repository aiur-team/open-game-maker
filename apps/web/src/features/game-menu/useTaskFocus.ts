import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

export function useTaskFocus(
  page: RefObject<HTMLDivElement | null>,
  back: RefObject<HTMLButtonElement | null>,
  open: boolean,
  selected: boolean,
  groupsKey: string,
) {
  const focusedRow = useRef<{ key: string; button: number } | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || selected || !focusedRow.current || document.activeElement !== document.body) return;
    const row = [...(page.current?.querySelectorAll<HTMLElement>('[data-task-row-key]') ?? [])].find(
      (item) => item.dataset.taskRowKey === focusedRow.current?.key,
    );
    (row?.querySelectorAll<HTMLButtonElement>('button')[focusedRow.current.button] ?? back.current)?.focus();
  }, [groupsKey, open, selected, page, back]);
  return (event: FocusEvent) => {
    const element = event.target as HTMLElement;
    const row = element.closest<HTMLElement>('[data-task-row-key]');
    focusedRow.current = row
      ? {
          key: row.dataset.taskRowKey!,
          button: [...row.querySelectorAll('button')].indexOf(element as HTMLButtonElement),
        }
      : undefined;
  };
}

/** The inline expansion temporarily unmounts its opener. Focus after React has restored the row. */
export function restoreRequestFocus(page: HTMLElement | null, key: string, fallback: HTMLElement | null) {
  requestAnimationFrame(() => {
    const row = [...(page?.querySelectorAll<HTMLElement>('[data-task-row-key]') ?? [])].find(
      (element) => element.dataset.taskRowKey === key,
    );
    (row?.querySelector<HTMLButtonElement>('.task-open') ?? fallback)?.focus();
  });
}
