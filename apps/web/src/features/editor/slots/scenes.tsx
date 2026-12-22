import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { sceneList } from '../scenes/scene-api';
import { SceneHistory } from '../scenes/SceneHistory';
import { SceneList } from '../scenes/SceneList';
import { useEditorShell, type EditorPanelProps } from '../shell';
import '../scenes/scene-panel.css';

/** The creator's map scenes, or the history of the open one. */
export default function ScenesPanel(props: EditorPanelProps<'scenes'>) {
  const { gameId, scene } = useEditorShell();
  const { data } = useQuery(sceneList(gameId));
  const [history, setHistory] = useState<string>();
  const closeHistory = useCallback(() => setHistory(undefined), []);
  const open = data?.find(({ id }) => id === scene);
  return open && open.id === history ? (
    <SceneHistory scene={open} onClose={closeHistory} />
  ) : (
    <SceneList {...props} onHistory={setHistory} />
  );
}
