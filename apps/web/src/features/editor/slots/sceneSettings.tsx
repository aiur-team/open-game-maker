import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { EditorCategory } from '@ogm/contracts/browser';

import { GlassButton, GlassDevControl, GlassInput, GlassSwitch } from '../../../components/glass';
import { refusal } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { EditorFields } from '../fields/EditorFields';
import { scenesChip, shownFields } from '../scenes/open-in-game';
import { decideScene, keepListed, sceneList, sceneName, type ListedScene } from '../scenes/scene-api';
import { draftNote, refusedNow } from '../scenes/scene-note';
import {
  isDrawingSaved,
  reopenScene,
  reopenSoon,
  saveScene,
  sceneWork,
  setSceneSettings,
  useSceneWork,
  type SceneWork,
} from '../scenes/scene-work';
import { TryScene } from '../scenes/TryScene';
import { useBlank } from '../scenes/use-blank';
import { SearchAssets } from '../SearchAssets';
import { useEditorShell, usePanelTrail } from '../shell';
import '../scenes/scene-panel.css';

/** The open scene's settings (V2SceneSettings.dc.html): its name, the fields the game declares, and the pool. */
export default function SceneSettings({ category, scene }: { category: EditorCategory; scene: string }) {
  const { data, isError } = useQuery(sceneList(useEditorShell().gameId));
  const listed = data?.find(({ id }) => id === scene);
  if (listed) return <Settings category={category} scene={listed} />;
  return data || isError ? <p role="alert">Could not read the scene</p> : null;
}

function Settings({ category, scene }: { category: EditorCategory; scene: ListedScene }) {
  const { gameId, open, openSettings } = useEditorShell();
  const client = useQueryClient();
  const work = useSceneWork(gameId, scene.id);
  const chip = scenesChip([category]);
  const name = work.settings?.name ?? scene.name ?? sceneName(scene);
  const title = sceneName(scene);
  const inPool = work.settings?.inPool ?? scene.inPool;
  /* As in the list, one only just started needs a reason once it should be in the pool. */
  const plain = useBlank(gameId, scene, work) && !inPool;
  const refused = plain ? undefined : refusedNow(work.refused, scene, work);
  usePanelTrail(
    useMemo(
      () => [{ label: title, open: () => openSettings(undefined) }, { label: 'Settings' }],
      // The shell makes a new function on every render.
      [title],
    ),
  );

  const from = () => sceneWork(gameId, scene.id).settingsFrom ?? scene;
  /* What the creator changes stays until it is saved, like the drawing, through Play and other panels. */
  const edit = (change: SceneWork['settings']) =>
    setSceneSettings(gameId, scene.id, { ...sceneWork(gameId, scene.id).settings, ...change }, from());
  const save = useMutation({
    mutationFn: async () => {
      const { settings } = sceneWork(gameId, scene.id);
      const start = from();
      const fields = chip && { fields: shownFields(chip, start, { settings }) };
      const seen = { name: start.name, fields: chip ? shownFields(chip, start) : start.fields, inPool: start.inPool };
      const saved = await decideScene(gameId, scene.id, { ...settings, ...fields, seen });
      keepListed(client, gameId, saved);
      const later = sceneWork(gameId, scene.id).settings;
      if (later === settings) setSceneSettings(gameId, scene.id, undefined);
      else setSceneSettings(gameId, scene.id, later, saved);
      if (!isDrawingSaved(sceneWork(gameId, scene.id))) return saveScene(gameId, scene.id);
      reopenScene(gameId, scene.id);
      return true;
    },
    onError: async (error) => {
      if (!refusal(error, 'scene_settings_changed')) return pushToast('Not saved');
      const now = await client.fetchQuery({ ...sceneList(gameId), staleTime: 0 });
      const { settings } = sceneWork(gameId, scene.id);
      setSceneSettings(
        gameId,
        scene.id,
        settings,
        now.find(({ id }) => id === scene.id),
      );
      pushToast('Not saved: someone else changed the same settings. Save again to replace theirs.');
    },
  });

  return (
    <div className="set">
      <SearchAssets path={[]} />
      <GlassInput
        aria-label="Scene name"
        placeholder="Scene name"
        maxLength={60}
        value={name}
        onChange={({ currentTarget }) => edit({ name: currentTarget.value })}
      />
      {chip ? (
        <>
          <EditorFields
            fields={chip.fields ?? []}
            values={{ ...scene.fields, ...work.settings?.fields }}
            onChange={(id, value) => {
              edit({ fields: { ...sceneWork(gameId, scene.id).settings?.fields, [id]: value } });
              reopenSoon(gameId, scene.id);
            }}
          />
          <GlassDevControl label="In the pool">
            <GlassSwitch aria-label="In the pool" checked={inPool} onCheckedChange={(next) => edit({ inPool: next })} />
          </GlassDevControl>
          <output className="scene-refused">{refused === undefined ? null : draftNote(refused)}</output>
        </>
      ) : null}
      <div className="two">
        <TryScene scene={scene} tone="ghost" />
        <GlassButton
          material="canvas"
          tone="go"
          size="sm"
          disabled={save.isPending || work.saving}
          onClick={() => save.mutate(undefined, { onSuccess: (saved) => saved && showList() })}
        >
          Save
        </GlassButton>
      </div>
    </div>
  );

  function showList() {
    for (const entry of category.subcategories) {
      if (entry.kind === 'scenes') return open(category.id, entry.id);
    }
    openSettings(undefined);
  }
}
