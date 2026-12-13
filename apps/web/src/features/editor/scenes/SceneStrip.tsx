import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassPane } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { createEditorScene } from '../api';
import { isAgent, loadScenes, newSceneId, scenarioCards, sceneTitle, type SceneCard } from './scene-source';
import './scene-strip.css';

/**
 * The edit page's scene chips (Kevin's pick B on #1191): every scene of the game, who changed it last, and a +. The
 * running build's declared scenarios follow, so the editor can start any of them (#1281).
 */
export function SceneStrip({
  gameId,
  build,
  scenarios,
  panelOpen,
  hideToggle = false,
  canCreate = false,
  onReselect,
}: {
  gameId: string;
  /** The running build; its scenarios are only offered while it runs. */
  build?: string;
  scenarios?: readonly string[];
  panelOpen?: boolean;
  hideToggle?: boolean;
  canCreate?: boolean;
  onReselect?(): void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  /** `fixture` shows the sample scenes. */
  const source = searchParams.get('scenes');
  /** The open scene; without one, the game's running scenario picks the card until the game loads scene documents. */
  const scene = searchParams.get('scene');
  const scenario = searchParams.get('scenario');
  const onOpen = (card: Pick<SceneCard, 'id' | 'scenario'>) => {
    if (onReselect && card.id === scene && card.scenario === undefined && scenario === null) {
      onReselect();
      return;
    }
    const next = new URLSearchParams(searchParams);
    if (next.get('scene') !== card.id) next.delete('rev');
    next.set('scene', card.id);
    if (card.scenario === undefined) next.delete('scenario');
    else next.set('scenario', card.scenario);
    setSearchParams(next, { replace: true });
  };
  const scope = JSON.stringify([gameId, source]);
  const search = searchParams.toString();
  const currentSearch = useRef(search);
  currentSearch.current = search;
  const [list, setList] = useState<{ scope: string; scenes: SceneCard[] }>();
  const loaded = list?.scope === scope ? list.scenes : undefined;
  const createRequest = useRef<AbortController | undefined>(undefined);
  const rejectedIds = useRef(new Set<string>());
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const creationEnabled = source !== 'fixture' && canCreate;
  /* The list outlives the frame: picking a scenario remounts the game, which reports its scenarios again once ready.
     It belongs to one build, so another build's chips never start a scenario this one lacks. */
  const [declared, setDeclared] = useState<{ build?: string; names: readonly string[] }>({ names: [] });
  useEffect(() => {
    if (scenarios?.length) setDeclared({ build, names: scenarios });
  }, [build, scenarios]);
  const scenes = [...(loaded ?? []), ...scenarioCards(declared.build === build ? declared.names : [], loaded ?? [])];
  /** The chips start hidden behind the map button (Kevin, #1191). */
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (panelOpen !== undefined) setShown(panelOpen);
  }, [panelOpen]);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setCreating(false);
    return () => {
      createRequest.current?.abort();
      createRequest.current = undefined;
      rejectedIds.current.clear();
    };
  }, [scope]);
  useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = async (attempt: number) => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]);
      const scenes = await loadScenes(gameId, source, signal);
      if (controller.signal.aborted) return;
      if (scenes) setList({ scope, scenes });
      else if (attempt < 3) {
        retry = setTimeout(() => void read(attempt + 1), 5_000);
        return;
      }
      setRefreshing(false);
    };
    void read(1);
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [gameId, source, scope, refresh]);
  const create = async () => {
    if (!creationEnabled || !loaded || refreshing || createRequest.current) return;
    const controller = new AbortController();
    createRequest.current = controller;
    setCreating(true);
    // Incomplete repository histories reserve their IDs without appearing in the scene list.
    const unavailableIds = [...new Set([...scenes.map(({ id }) => id), ...rejectedIds.current])];
    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        const id = newSceneId(unavailableIds);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]);
        try {
          const { rev, author } = await createEditorScene(gameId, id, signal);
          if (controller.signal.aborted) return;
          setList({ scope, scenes: [...loaded, { id, rev, author, title: sceneTitle(id) }] });
          if (currentSearch.current === search) onOpen({ id });
          return;
        } catch (error) {
          if (controller.signal.aborted) return;
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
          rejectedIds.current.add(id);
          unavailableIds.push(id);
        }
      }
      throw new Error('No scene id available');
    } catch {
      setRefreshing(true);
      setRefresh((value) => value + 1);
      pushToast('Could not create scene');
    } finally {
      if (createRequest.current === controller) {
        createRequest.current = undefined;
        setCreating(false);
      }
    }
  };
  const open = scenes.find((card) =>
    scene !== null ? card.id === scene : scenario !== null && card.scenario === scenario,
  );
  useEffect(() => {
    layer.current
      ?.querySelector('.scene-chip[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [open?.id]);
  if (scenes.length === 0 && !panelOpen && !creationEnabled) return null;
  return (
    <div className="scene-strip-layer" ref={layer}>
      {!hideToggle && (
        <GlassOrb
          className="scene-strip-toggle"
          aria-label="Scenes"
          pressed={shown}
          onClick={() => setShown((value) => !value)}
        >
          <Icon name="map" />
        </GlassOrb>
      )}
      <GlassPane
        strong
        className={shown ? 'scene-strip' : 'scene-strip is-hidden'}
        inert={!shown}
        aria-label="Scenes"
        role="group"
      >
        <GlassOrb
          className="scene-strip-add"
          aria-label="New scene"
          disabled={!creationEnabled || !loaded || refreshing || creating}
          onClick={() => void create()}
        >
          <Icon name="plus" />
        </GlassOrb>
        {scenes.map((card) => {
          const agent = isAgent(card.author);
          return (
            <button
              key={card.id}
              className="scene-chip"
              type="button"
              aria-pressed={card === open}
              aria-label={chipLabel(card, agent)}
              onClick={() => onOpen(card)}
            >
              <span className="scene-chip-picture">
                {card.thumbnail ? (
                  <img src={card.thumbnail} alt="" />
                ) : (
                  <span className="scene-chip-letter">{card.title.charAt(0)}</span>
                )}
                <span className={`scene-chip-who${agent ? ' is-agent' : ''}${card.live ? ' is-live' : ''}`}>
                  <Icon name={agent ? 'agent' : 'person'} />
                </span>
              </span>
              <span className="scene-chip-name">{card.title}</span>
            </button>
          );
        })}
      </GlassPane>
    </div>
  );
}

/** Who changed the scene, its revision and the ticket that started it. */
function chipLabel(card: SceneCard, agent: boolean): string {
  const who = card.live ? 'an agent is changing it' : agent ? 'changed by an agent' : 'changed by you';
  return [card.title, who, card.rev > 0 && `revision ${card.rev}`, card.ticket && `from ticket ${card.ticket}`]
    .filter(Boolean)
    .join(', ');
}
