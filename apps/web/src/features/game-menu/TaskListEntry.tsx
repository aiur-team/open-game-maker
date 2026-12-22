import type { ComponentProps } from 'react';
import { NeedsYou } from './NeedsYou';
import { useTaskListData } from './useTaskListData';

type TaskListEntryProps = Omit<
  ComponentProps<typeof NeedsYou>,
  keyof ReturnType<typeof useTaskListData>['props'] | 'onOpenChange'
> & {
  input: Parameters<typeof useTaskListData>[0];
  onCloseList(): void;
};

export function TaskListEntry({ input, onCloseList, ...props }: TaskListEntryProps) {
  const taskList = useTaskListData(input);
  return (
    <NeedsYou
      {...props}
      {...taskList.props}
      onOpenChange={(next) => {
        taskList.onOpenChange(next);
        if (!next) onCloseList();
      }}
    />
  );
}
