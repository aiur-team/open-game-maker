import { useOutletContext } from 'react-router';
import { MergeScreen } from './MergeScreen';

function EditableMerge() {
  const { readOnly } = useOutletContext<{ readOnly: boolean }>();
  return readOnly ? null : <MergeScreen />;
}

export const mergeRoute = { path: 'merge/:planId?', element: <EditableMerge /> };
