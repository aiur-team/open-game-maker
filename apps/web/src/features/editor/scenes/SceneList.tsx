import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';

import { Icon } from '../../../components/Icon';
import {
  GlassBoardButton,
  GlassButton,
  GlassEditorAlbum,
  GlassEditorTrack,
  GlassInput,
} from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { SearchAssets } from '../SearchAssets';
import { EditorIcon, PanelTools, useEditorShell, type EditorPanelProps } from '../shell';
import {
  decideScene,
  keepListed,
  newEditorScene,
  sceneList,
  sceneName,
  type ListedScene,
  type SceneDecision,
} from './scene-api';
import { useGoTo } from './go-to';
import { usePoolRoll } from './PoolRoll';
import { SceneStarts } from './SceneStarts';
import { agentsOwn, draftNote, refusedNow, settingsNote } from './scene-note';
import { ScenePicture } from './ScenePicture';
import { canCreateScene, sceneTitle } from './scene-source';
import { readScene, reopenScene, saveScene, setSceneDeleted, useDeletedScenes, useSceneWork } from './scene-work';
import { startScene, type Start } from './start-scene';
import { TryScene } from './TryScene';
import { useBlank } from './use-blank';

const newestFirst = (left: ListedScene, right: ListedScene) =>
  right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id);

/** What the list can do with a scene. Each choice is saved at once. */
function useSceneActions(gameId: string) {
  const client = useQueryClient();
  const decision = useMutation({
    mutationFn: ({ id, ...next }: SceneDecision & { id: string }) => decideScene(gameId, id, next),
    onSuccess: (scene, { deleted }) => {
      if (deleted !== undefined) setSceneDeleted(gameId, scene.id, deleted ? scene : undefined);
      keepListed(client, gameId, scene, deleted);
    },
    onError: () => pushToast('Not saved'),
  });
  const start = useMutation({
    mutationFn: async ({ copy, from }: { copy?: ListedScene; from?: Start } = {}) => {
      if (copy && !(await saveScene(gameId, copy.id))) return undefined;
      const { doc } = await (from
        ? startScene(gameId, from)
        : newEditorScene(gameId, copy && { from: copy.id, name: `${sceneName(copy)} copy` }));
      await client.invalidateQueries({ queryKey: sceneList(gameId).queryKey, exact: true });
      return doc.scene;
    },
    onError: () => pushToast('Scene not created'),
  });
  return { decision, start };
}

/**
 * The creator's scenes: the ones in the game's pool, then the drafts (V2SceneNew and V2ScenePool.dc.html). Pressing one
 * opens it on the canvas. A pooled scene's minus takes it out of the pool; a draft's deletes it.
 */
export function SceneList({
  category,
  subcategory,
  onHistory,
}: EditorPanelProps<'scenes'> & { onHistory(scene: string): void }) {
  const { gameId, editor, scene: openId } = useEditorShell();
  const { frame, manifest } = editor;
  const shown = new URLSearchParams(editor.editorSearch);
  const list = useQuery({
    ...sceneList(gameId),
    /* It may only be out of reach for a moment, and a new scene waits for it. */
    refetchInterval: ({ state }) => (state.status === 'error' ? 5_000 : false),
  });
  const deleted = useDeletedScenes(gameId);
  const { decision, start } = useSceneActions(gameId);
  const [created, setCreated] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const go = useGoTo();

  const scenes = [...(list.data ?? [])].sort(newestFirst);
  const opened = scenes.find(({ id }) => id === openId);
  const inPool = scenes.filter((scene) => scene.inPool && scene.refused === undefined);
  const drafts = [...scenes.filter((scene) => !inPool.includes(scene)), ...deleted].sort(newestFirst);
  /* Which of them no scene shows is known once the scenes are. */
  const scenarios = list.isPending
    ? []
    : (manifest.scenarios ?? []).filter((name) => scenes.every(({ id }) => id !== name));
  const canCreate =
    canCreateScene(manifest.dimension, subcategory.view) &&
    frame?.state().sceneLoading === true &&
    shown.get('room') === null;
  const canStart = canCreate && list.isSuccess && !start.isPending;

  const roll = usePoolRoll(frame, inPool, (id) => go({ scene: id }));

  const open = ({ id }: ListedScene) => {
    if (id !== opened?.id) return go({ scene: id });
    /* Once more for the open one: it may not have opened, or an agent may have changed it since. */
    void readScene(gameId, id).then(
      () => reopenScene(gameId, id),
      () => pushToast('Could not read scene'),
    );
  };
  const create = (what: { copy?: ListedScene; from?: Start } = {}) =>
    start.mutate(what, {
      onSuccess: (scene) => {
        if (scene === undefined) return;
        setChoosing(false);
        setCreated(scene);
        go({ scene });
      },
    });
  const remove = (scene: ListedScene) =>
    decision.mutate(
      { id: scene.id, deleted: true },
      {
        onSuccess: () => {
          if (scene.id !== opened?.id) return;
          /* Another scene takes its place: with none open the game starts over, and the editor with it. */
          const next = scenes.find(({ id }) => id !== scene.id);
          go(next ? { scene: next.id } : {});
        },
      },
    );

  const picture = (
    <span className="pp">
      <EditorIcon name={subcategory.icon ?? category.icon} />
    </span>
  );
  const row = (scene: ListedScene, note: string | undefined, action: ReactNode) => (
    <SceneRow
      key={scene.id}
      scene={scene}
      note={note}
      /* V2SceneNew marks the open draft, V2ScenePool no scene of the pool. */
      current={scene === opened && (inPool.includes(scene) ? 'plain' : true)}
      picture={picture}
      colour={roll.colours.get(scene.id)}
      action={action}
      onOpen={deleted.includes(scene) ? undefined : () => open(scene)}
    />
  );
  const button = (label: string, icon: 'minus' | 'undo', onClick: () => void) => (
    <GlassBoardButton className="gb round" aria-label={label} disabled={decision.isPending} onClick={onClick}>
      <EditorIcon name={icon} size={18} stroke={icon === 'minus' ? 2.4 : 2} />
    </GlassBoardButton>
  );

  return (
    <div ref={root}>
      <SearchAssets path={[]} />
      {choosing && subcategory.starts ? (
        <SceneStarts
          category={category}
          starts={subcategory.starts}
          disabled={!canStart}
          onStart={(from) => create({ from })}
        />
      ) : opened?.name === '' ? (
        <NewSceneName
          key={opened.id}
          autoFocus={opened.id === created}
          onName={(name) => decision.mutate({ id: opened.id, name })}
          onDone={() => root.current?.querySelector<HTMLElement>('[aria-current] > button')?.focus()}
        />
      ) : null}
      {list.isError ? <p role="alert">Could not read the scenes</p> : null}
      <div className="ab-albums">
        <GlassEditorAlbum
          label={subcategory.pool.label}
          note={subcategory.pool.note}
          count={list.data && inPool.length}
          action={
            <>
              {roll.button}
              {canCreate ? (
                <GlassBoardButton
                  className="gb round"
                  aria-label="New scene"
                  aria-expanded={subcategory.starts && choosing}
                  disabled={!canStart}
                  onClick={() => (subcategory.starts ? setChoosing(!choosing) : create())}
                >
                  <EditorIcon name="plus" size={18} stroke={2.4} />
                </GlassBoardButton>
              ) : null}
            </>
          }
        >
          {roll.picture}
          {inPool.map((scene) =>
            row(
              scene,
              scene.checked ? settingsNote(subcategory.fields, scene) : 'Not checked yet',
              button(`Remove ${sceneName(scene)} from the pool`, 'minus', () =>
                decision.mutate({ id: scene.id, inPool: false }),
              ),
            ),
          )}
        </GlassEditorAlbum>
        {drafts.length > 0 ? (
          <GlassEditorAlbum label="Draft scenes">
            {drafts.map((scene) =>
              deleted.includes(scene)
                ? row(
                    scene,
                    'Deleted',
                    button(`Bring ${sceneName(scene)} back`, 'undo', () =>
                      decision.mutate({ id: scene.id, deleted: false }),
                    ),
                  )
                : row(
                    scene,
                    undefined,
                    button(`Delete ${sceneName(scene)} draft`, 'minus', () => remove(scene)),
                  ),
            )}
          </GlassEditorAlbum>
        ) : null}
      </div>
      {opened && opened.name !== '' ? (
        <>
          <div className="set scene-actions">
            <div className="two">
              <GlassButton material="canvas" tone="ghost" size="sm" onClick={() => onHistory(opened.id)}>
                History
              </GlassButton>
              <TryScene key={opened.id} scene={opened} tone="info" />
            </div>
          </div>
          {canCreate ? (
            <PanelTools>
              <GlassBoardButton
                className="gb round"
                aria-label={`Duplicate ${sceneName(opened)}`}
                disabled={!canStart}
                onClick={() => create({ copy: opened })}
              >
                <Icon name="copy" size={18} />
              </GlassBoardButton>
            </PanelTools>
          ) : null}
        </>
      ) : null}
      {/* The build's own test scenes, which the boards don't have: after History and Try it. */}
      {scenarios.length > 0 ? (
        <div className="ab-albums scene-scenarios">
          <GlassEditorAlbum label="Scenarios">
            {scenarios.map((name) => (
              <GlassEditorTrack
                key={name}
                name={sceneTitle(name.replace('/', ' '))}
                current={name === shown.get('scenario')}
                art={<span className="ab-art">{picture}</span>}
                onOpen={() => go({ scenario: name })}
              />
            ))}
          </GlassEditorAlbum>
        </div>
      ) : null}
    </div>
  );
}

/** A scene of the pool or a deleted one with its note, or a draft with what keeps it one. A deleted one doesn't open. */
function SceneRow({
  scene,
  note,
  picture,
  colour,
  onOpen,
  ...track
}: {
  scene: ListedScene;
  note?: string;
  current: boolean | 'plain';
  picture: ReactNode;
  /** Its colour on the plan of the last roll. */
  colour?: string;
  action: ReactNode;
  onOpen?(): void;
}) {
  const { gameId } = useEditorShell();
  const work = useSceneWork(gameId, scene.id);
  const blank = useBlank(gameId, scene, work, onOpen !== undefined);
  /* One only just started is a plain draft (V2SceneNew.dc.html). It needs a reason once it should be in the pool. */
  const why = note !== undefined || (blank && !scene.inPool) ? undefined : refusedNow(scene.refused, scene, work);
  const refused = why !== undefined && (why === scene.refused || why === work.found?.refused);
  const art = blank ? null : <ScenePicture gameId={gameId} scene={scene} fallback={refused ? null : picture} />;
  return (
    <GlassEditorTrack
      {...track}
      name={sceneName(scene)}
      dimmed={!onOpen || refused}
      art={
        <span className="ab-art" style={colour === undefined ? undefined : { outline: `3px solid ${colour}` }}>
          {art}
          {refused ? <Refused /> : null}
        </span>
      }
      onOpen={onOpen}
    >
      <span className="ab-tsub">
        <span className={refused ? 'scene-refused' : undefined}>{note ?? draftNote(why ?? agentsOwn(scene))}</span>
      </span>
    </GlassEditorTrack>
  );
}

/** The boards' warning over the picture of a scene the game refuses. */
const Refused = () => (
  <span className="pp scene-refused">
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.5" />
    </svg>
  </span>
);

/** The first name of a new scene. Later ones are among its settings. */
function NewSceneName({
  autoFocus,
  onName,
  onDone,
}: {
  autoFocus: boolean;
  onName(name: string): void;
  onDone(): void;
}) {
  const [name, setName] = useState('');
  return (
    <div className="set scene-name">
      <GlassInput
        aria-label="Scene name"
        placeholder="Scene name"
        autoFocus={autoFocus}
        maxLength={60}
        value={name}
        onChange={({ currentTarget }) => setName(currentTarget.value)}
        onBlur={() => {
          if (name.trim()) onName(name.trim());
        }}
        /* Leaving the input saves the name. */
        onKeyDown={({ key }) => {
          if (key === 'Enter') onDone();
        }}
      />
    </div>
  );
}
