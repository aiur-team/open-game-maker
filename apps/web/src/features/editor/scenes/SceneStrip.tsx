import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassPane } from '../../../components/glass';
import { FocusZone } from '../../../lib/input';
import { EDITOR_FOCUS_ZONES } from '../focus';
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
  compactToggle = false,
  onOpenChange,
  onAvailabilityChange,
  preserveRun = false,
  beforeOpen,
  revision,
  onSceneOpen,
}: {
  gameId: string;
  /** The running build; its scenarios are only offered while it runs. */
  build?: string;
  scenarios?: readonly string[];
  panelOpen?: boolean;
  hideToggle?: boolean;
  /** Keep the standalone trigger on short landscape screens, where the tool rail omits Scenes. */
  compactToggle?: boolean;
  onOpenChange?(open: boolean): void;
  onAvailabilityChange?(available: boolean): void;
  /** Opening a saved scene in a live session must not restart its running scenario. */
  preserveRun?: boolean;
  /** Finish saving the current scene before selecting another chip. */
  beforeOpen?(): Promise<boolean>;
  revision?: number;
  onSceneOpen?(): void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentSearch = useRef(searchParams);
  currentSearch.current = searchParams;
  /** `fixture` shows the sample scenes. */
  const source = searchParams.get('scenes');
  /** The open scene; without one, the game's running scenario picks the card until the game loads scene documents. */
  const scene = searchParams.get('scene');
  const scenario = searchParams.get('scenario');
  const [loaded, setScenes] = useState<SceneCard[]>([]);
  /* The list outlives the frame: picking a scenario remounts the game, which reports its scenarios again once ready.
     It belongs to one build, so another build's chips never start a scenario this one lacks. */
  const [declared, setDeclared] = useState<{ build?: string; names: readonly string[] }>({ names: [] });
  useEffect(() => {
    if (scenarios?.length) setDeclared({ build, names: scenarios });
  }, [build, scenarios]);
  const scenes = [...loaded, ...scenarioCards(declared.build === build ? declared.names : [], loaded)];
  const available = scenes.length > 0 || canCreateScene();
  useEffect(() => onAvailabilityChange?.(available), [available, onAvailabilityChange]);
  /** The chips start hidden behind the map button (Kevin, #1191). */
  const [localOpen, setLocalOpen] = useState(false);
  const shown = panelOpen ?? localOpen;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    void loadScenes(gameId, source).then((loaded) => current && setScenes(loaded));
    return () => {
      current = false;
    };
  }, [gameId, source, revision]);
  const open =
    loaded.find((card) => card.id === scene) ??
    (scenario !== null && (scene === null || scene === scenario)
      ? scenes.find((card) => card.scenario === scenario)
      : undefined);
  useEffect(() => {
    strip.current
      ?.querySelector('.scene-chip[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [open?.id, open?.runtimeOnly]);
  const onOpen = async (card: SceneCard, add = false) => {
    const next = new URLSearchParams(searchParams);
    if (card.runtimeOnly) next.delete('scene');
    else next.set('scene', card.id);
    next.delete('rev');
    if (card.scenario !== undefined) next.set('scenario', card.scenario);
    else if (!card.namedMap && !preserveRun) next.delete('scenario');
    if (next.toString() === searchParams.toString()) {
      onSceneOpen?.();
      onOpenChange?.(false);
      return;
    }
    if (beforeOpen && (!(await beforeOpen()) || !strip.current || currentSearch.current !== searchParams)) return;
    if (add) setScenes((previous) => [...previous, card]);
    setSearchParams(next, { replace: true });
    onSceneOpen?.();
    onOpenChange?.(false);
  };

  if (!available && !panelOpen) return null;
  return (
    <FocusZone id={EDITOR_FOCUS_ZONES.scenes} className="scene-strip-layer" domNavigation="horizontal">
      {!hideToggle && (!compactToggle || scenes.length > 0) && (
        <GlassOrb
          className={compactToggle ? 'scene-strip-toggle is-compact' : 'scene-strip-toggle'}
          size={compactToggle ? 'sm' : undefined}
          aria-label="Scenes"
          pressed={shown}
          onClick={() => (onOpenChange ?? setLocalOpen)(!shown)}
        >
          <Icon name="map" />
        </GlassOrb>
      )}
      <GlassPane
        ref={strip}
        strong
        className={shown ? 'scene-strip' : 'scene-strip is-hidden'}
        inert={!shown}
        aria-label="Scenes"
        role="group"
      >
        <GlassOrb
          className="scene-strip-add"
          aria-label="New scene"
          disabled={!canCreateScene()}
          onClick={() => void onOpen(newScene(scenes), true)}
        >
          <Icon name="plus" />
        </GlassOrb>
        {scenes.map((card) => {
          const agent = isAgent(card.author);
          return (
            <button
              key={`${card.runtimeOnly ? 'scenario' : 'scene'}:${card.id}`}
              className="scene-chip"
              type="button"
              aria-pressed={card === open}
              aria-label={chipLabel(card, agent)}
              onClick={() => void onOpen(card)}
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
    </FocusZone>
  );
}

/** Who changed the scene, its revision and the ticket that started it. */
function chipLabel(card: SceneCard, agent: boolean): string {
  const who = card.live ? 'an agent is changing it' : agent ? 'changed by an agent' : 'changed by you';
  return [card.title, who, card.rev > 0 && `revision ${card.rev}`, card.ticket && `from ticket ${card.ticket}`]
    .filter(Boolean)
    .join(', ');
}
