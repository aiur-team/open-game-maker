import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { Icon } from '../../../components/Icon';
import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { EditorIcon, useEditorShell, usePanelTrail } from '../shell';
import { sceneHistory, sceneList, sceneName, type ListedScene } from './scene-api';
import { isAgent } from './scene-source';
import { goBackToRevision } from './scene-work';

const time = (at: string) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Every saved revision of the open scene, newest first. Going back to one adds a revision, so nothing is lost. */
export function SceneHistory({ scene, onClose }: { scene: ListedScene; onClose(): void }) {
  const { gameId, editor } = useEditorShell();
  const client = useQueryClient();
  const history = useQuery({ ...sceneHistory(gameId, scene.id), staleTime: 0 });
  const name = sceneName(scene);
  usePanelTrail(useMemo(() => [{ label: name, open: onClose }, { label: 'History' }], [name, onClose]));
  const goBack = useMutation({
    mutationFn: (rev: number) => goBackToRevision(gameId, scene.id, rev),
    onError: () => pushToast('Not changed back'),
    /* The list goes along: it shows who changed a scene last, and the newest revision is not checked yet. */
    onSettled: () => client.invalidateQueries({ queryKey: sceneList(gameId).queryKey }),
  });
  const newest = history.data?.[0]?.rev;
  return (
    <div className="ab-albums">
      <GlassEditorAlbum label={name} count={history.data?.length}>
        {history.isError ? <p role="alert">Could not read the history</p> : null}
        {history.data?.map(({ rev, author, label, createdAt }) => (
          <GlassEditorTrack
            key={rev}
            name={`Revision ${rev}`}
            current={rev === newest}
            art={
              <span className="ab-art">
                <span className="pp">
                  <Icon name={isAgent(author) ? 'agent' : 'person'} size={20} />
                </span>
              </span>
            }
            action={
              rev === newest ? null : (
                <GlassBoardButton
                  className="gb round"
                  aria-label={`Go back to revision ${rev}`}
                  disabled={goBack.isPending || editor.bar.disabled}
                  onClick={() => goBack.mutate(rev)}
                >
                  <EditorIcon name="undo" size={18} />
                </GlassBoardButton>
              )
            }
          >
            <span className="ab-tsub">
              <span>{[label, time(createdAt)].filter(Boolean).join(' · ')}</span>
            </span>
          </GlassEditorTrack>
        ))}
      </GlassEditorAlbum>
    </div>
  );
}
