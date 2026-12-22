import { apiMediaProps } from '../../../lib/api/origin';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Icon } from '../../../components/Icon';
import { awakeTimeout } from '../../../lib/awake';
import { GlassOrb, GlassPane } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { createEditorScene } from '../api';
import { canCreateScene, isAgent, loadScenes, newScene, scenarioCards, type SceneCard } from './scene-source';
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
  dimension,
  canCreate = true,
  onReselect,
}: {
  gameId: string;
  /** The running build; its scenarios are only offered while it runs. */
  build?: string;
  scenarios?: readonly string[];
  panelOpen?: boolean;
  hideToggle?: boolean;
  dimension?: '2d' | '3d';
  /** Whether this session may create a scene, beyond the game's dimension. */
  canCreate?: boolean;
  /** Pressing the open scene's chip again reloads it. */
  onReselect?(): void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const latest = useRef({ gameId, search: searchParams.toString() });
  latest.current = { gameId, search: searchParams.toString() };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** `fixture` shows the sample scenes. */
  const source = searchParams.get('scenes');
  /** The open scene; without one, the game's running scenario picks the card until the game loads scene documents. */
  const scene = searchParams.get('scene');
  const scenario = searchParams.get('scenario');
  const onOpen = (card: SceneCard) => {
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
  const [loaded, setScenes] = useState<SceneCard[]>([]);
  const reserved = useRef<SceneCard[]>([]);
  const createRequest = useRef<AbortController | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [refreshNumber, setRefreshNumber] = useState(0);
  /* The list outlives the frame: picking a scenario remounts the game, which reports its scenarios again once ready.
     It belongs to one build, so another build's chips never start a scenario this one lacks. */
  const [declared, setDeclared] = useState<{ build?: string; names: readonly string[] }>({ names: [] });
  useEffect(() => {
    if (scenarios?.length) setDeclared({ build, names: scenarios });
  }, [build, scenarios]);
  const scenes = [...loaded, ...scenarioCards(declared.build === build ? declared.names : [], loaded)];
  /** The chips start hidden behind the map button (Kevin, #1191). */
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (panelOpen !== undefined) setShown(panelOpen);
  }, [panelOpen]);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    let retry: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    setCreating(false);
    reserved.current = [];
    setLoading(true);
    setUnavailable(false);
    const refresh = () => {
      request = new AbortController();
      const pending = request;
      timeout = setTimeout(() => pending.abort(), 8_000);
      void loadScenes(gameId, source, pending.signal)
        .then((loaded) => {
          if (current) {
            setScenes(loaded ?? []);
            setUnavailable(loaded === undefined);
            setLoading(false);
            if (loaded === undefined) retry = awakeTimeout(refresh, 5_000);
          }
        })
        .finally(() => {
          if (timeout !== undefined) clearTimeout(timeout);
          if (request === pending) request = undefined;
        });
    };
    refresh();
    return () => {
      current = false;
      retry?.();
      if (timeout !== undefined) clearTimeout(timeout);
      request?.abort();
      createRequest.current?.abort();
    };
  }, [gameId, source, refreshNumber]);
  const open = scenes.find((card) =>
    scene !== null ? card.id === scene : scenario !== null && card.scenario === scenario,
  );
  useEffect(() => {
    layer.current
      ?.querySelector('.scene-chip[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [open?.id]);
  const creationEnabled = canCreate && canCreateScene(dimension);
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
          disabled={!creationEnabled || source === 'fixture' || creating || loading || unavailable}
          onClick={() => {
            const started = { ...latest.current };
            setCreating(true);
            const create = async () => {
              for (let attempt = 0; attempt < 8; attempt++) {
                if (!mounted.current || latest.current.gameId !== started.gameId) return;
                const card = newScene([...scenes, ...reserved.current]);
                const controller = new AbortController();
                createRequest.current = controller;
                const timeout = setTimeout(() => controller.abort(), 8_000);
                try {
                  const { rev } = await Promise.race([
                    createEditorScene(gameId, card.id, controller.signal),
                    new Promise<never>((_, reject) => {
                      controller.signal.addEventListener('abort', () => reject(new Error('Scene creation timed out')), {
                        once: true,
                      });
                    }),
                  ]);
                  if (!mounted.current || latest.current.gameId !== started.gameId) return;
                  const created = { ...card, rev };
                  setScenes((current) => [...current, created]);
                  if (latest.current.search === started.search) onOpen(created);
                  return;
                } catch (error) {
                  if (!(error instanceof ApiError) || error.status !== 409) throw error;
                  if (!mounted.current || latest.current.gameId !== started.gameId) return;
                  reserved.current.push(card);
                } finally {
                  clearTimeout(timeout);
                  if (createRequest.current === controller) createRequest.current = undefined;
                }
              }
              throw new Error('No scene id available');
            };
            void create()
              .catch((error: unknown) => {
                if (mounted.current && latest.current.gameId === started.gameId) {
                  setLoading(true);
                  setRefreshNumber((value) => value + 1);
                  if (!(error instanceof Error) || error.message !== 'Scene creation timed out')
                    pushToast('Scene not created');
                }
              })
              .finally(() => {
                if (mounted.current && latest.current.gameId === started.gameId) setCreating(false);
              });
          }}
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
                  <img {...apiMediaProps(card.thumbnail)} alt="" />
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
