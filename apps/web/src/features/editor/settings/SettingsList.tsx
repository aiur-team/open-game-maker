import { useEffect, useRef, useState, type ReactNode } from 'react';

import { CONTROLLER_CONTROL, type EditorAction, type EditorDial, type EditorPreset } from '@ogm/contracts/browser';

import { useEditorControls, useEditorShell, type EditorControls } from '../shell';
import { GlassBoardButton, GlassDevControlGroup } from '../../../components/glass';
import { useHailed } from '../chat-context/show-request';
import type { Light } from '../look/light';
import { ChangedColours, useColours } from '../properties/LookRow';
import { ButtonRow, PanelButton } from './ButtonRow';
import { CompareButton, useCompare, type Compared } from './compare';
import { hasInput, isLocked } from './control-inputs';
import { DialRow } from './DialRow';
import { filtered, filtersOf, grouped, type Filter } from './filter';
import { goAcross, listKeys } from './keys';
import { LinkedDrafts, useLinkedDrafts } from './linked-draft';
import { PresetRow } from './PresetRow';
import { presetControls } from './presets';
import { SettingRow } from './SettingRow';

/**
 * A list of the game's settings: a category's gear and an ordinary chip draw the same one (V2SettingsArena, V2SettingsMap
 * and V2LokiTuning, each .dc.html). Under the settings come the game's own buttons, then Revert, Compare and Save as
 * default in one row (prototypes/ui/editor-presets). What no drawing has ends the list.
 */
export function SettingsList({
  id,
  controls,
  actions = [],
  presets = [],
  dials = [],
  look,
  children,
  grid,
  isGridBelow,
  designer,
  hasColours = false,
}: {
  /** The list its presets are saved for, such as `arena/settings`. */
  id: string;
  /** Ids of the game's declared controls. */
  controls: readonly string[];
  actions?: readonly EditorAction[];
  presets?: readonly EditorPreset[];
  dials?: readonly EditorDial[];
  /** Of a look chip: its presets are pictures, and with a light Revert, Compare and Save as default have it too. */
  look?: { light?: Light; rows?(list: EditorControls, compare: ReturnType<typeof useCompare>): ReactNode };
  /** The editor's own buttons for this list. */
  children?: ReactNode;
  /** Snap and Grid. */
  grid?: ReactNode;
  /** They are a scroll away: the drawer is as high as its drawing without them. */
  isGridBelow?: boolean;
  /** Of the on-screen controls every player starts with: Revert, Compare and Save as default have them too. */
  designer?: ReactNode;
  /** Of a canvas: the colours its figures were given are in its list, and Revert, Compare and Save as default have them. */
  hasColours?: boolean;
}) {
  const { editor } = useEditorShell();
  const { session } = editor;
  const figures = useColours();
  const colours = hasColours ? figures : undefined;
  const light = look?.light;
  const list = useEditorControls([
    ...controls,
    ...(light ? [light.control] : []),
    ...(designer ? [CONTROLLER_CONTROL.id] : []),
    ...(colours ? [colours.id] : []),
  ]);
  const compare = useCompare(list);
  const rows = list.contexts.filter(({ control }) => hasInput(control));
  const kept = presetControls(rows.map(({ control }) => control));
  const pairs = actions.flatMap((_, index) => (index % 2 ? [] : [actions.slice(index, index + 2)]));
  const { onRevert, onSave, revertDisabled, saveDisabled } = list.actions;
  /* A list with nothing of its own opens on the designer. */
  const isDesigner = designer !== undefined && !rows.length && !actions.length && !children;
  const isSaved = useRef(false);
  const drafts = useLinkedDrafts();
  /* Without the game's own, a mix is worth keeping from two settings on. */
  const presetRow = (place: 'top' | 'end') =>
    presets.length || light || (!look && kept.length > 1) ? (
      <PresetRow
        key={id}
        {...{ list: id, place, declared: presets, controls: kept, light, isSaved }}
        isLook={look !== undefined}
      />
    ) : null;
  const isRecoloured = colours !== undefined && (colours.changed.length > 0 || list.changedIds.has(colours.id));
  const hasActions = rows.length > 0 || light !== undefined || designer !== undefined || isRecoloured;
  const revert = (
    <PanelButton tone="ghost" disabled={revertDisabled} onClick={onRevert}>
      Revert
    </PanelButton>
  );
  /* Beside the game's own buttons they are not on the board, so they come up once there is something for them to do. */
  const own = actions.length > 0 && hasActions && !look;
  const isTucked = own && revertDisabled && saveDisabled;
  const saveAsDefault = onSave ? (
    <PanelButton tone="go" disabled={saveDisabled} onClick={onSave}>
      Save as default
    </PanelButton>
  ) : null;
  const ending = (
    <ButtonRow>
      {revert}
      <CompareButton compare={compare} />
      {saveAsDefault}
    </ButtonRow>
  );
  const set = (
    <div className="set" onKeyDown={listKeys}>
      <ListProblems list={list} />
      {presetRow('top')}
      {look?.rows?.(list, compare)}
      <LinkedDrafts value={drafts}>
        {dials.map((dial) => (
          <DialRow key={dial.id} dial={dial} compared={compare.compared} />
        ))}
        <FilteredRows key={`${id} rows`} list={list} contexts={rows} compared={compare.compared} />
      </LinkedDrafts>
      {colours ? <ChangedColours colours={colours} compared={compare.compared} /> : null}
      {children}
      {isDesigner ? designer : null}
      {pairs.map((pair) => (
        <ButtonRow key={pair[0]!.id}>
          {pair.map(({ id, label }) => (
            <PanelButton
              key={id}
              tone={id === actions.at(-1)!.id ? 'go' : 'ghost'}
              disabled={session.readOnly}
              onClick={() => editor.onPanelAction?.(id)}
            >
              {label}
            </PanelButton>
          ))}
        </ButtonRow>
      ))}
      {hasActions && !own ? ending : null}
    </div>
  );
  if (look) return set;
  return (
    <>
      {set}
      {isGridBelow ? null : grid}
      {own && !isTucked ? (
        <div className="set" onKeyDown={listKeys}>
          {ending}
        </div>
      ) : null}
      {hasActions || isGridBelow ? (
        <div className="beyond" data-tucked={isTucked || undefined}>
          {isTucked ? (
            <div className="set" onKeyDown={listKeys}>
              {ending}
            </div>
          ) : null}
          {isGridBelow ? grid : null}
          <div className="set" onKeyDown={listKeys}>
            {presetRow('end')}
          </div>
          {designer && !isDesigner ? <div className="set">{designer}</div> : null}
        </div>
      ) : null}
    </>
  );
}

/** Why a change is not in the game, or not saved. */
export function ListProblems({ list }: { list: EditorControls }) {
  const { frame } = useEditorShell().editor;
  return (
    <>
      {frame?.state().errorCode === 'apply_failed' ? (
        <p role="alert">The game refused this change. Revert it, then try again.</p>
      ) : null}
      {list.error ? <p role="alert">{list.error}</p> : null}
    </>
  );
}

type RowsProps = { list: EditorControls; contexts: EditorControls['contexts']; compared?: Compared };

/** A long list opens with the settings that matter. All of them and the changed ones are a tap away. */
function FilteredRows({ list, contexts, compared }: RowsProps) {
  const filters = filtersOf(contexts);
  const [picked, setPicked] = useState<Filter>();
  /* What the chat opened is in view, whatever the list shows now. */
  const hailed = useHailed(({ control }) => control);
  const isHailed = contexts.some(({ control }) => control.id === hailed);
  useEffect(() => {
    if (isHailed) setPicked('All');
  }, [isHailed]);
  const count = contexts.filter(({ control }) => list.changedIds.has(control.id)).length;
  /* With nothing changed any more there would be nothing to see. */
  const filter = picked && filters.includes(picked) && (picked !== 'Changed' || count) ? picked : filters[0];
  return (
    <>
      {filters.length ? (
        <div className="seg" role="group" aria-label="Show" onKeyDown={goAcross}>
          {filters.map((name) => (
            <GlassBoardButton
              key={name}
              aria-pressed={name === filter}
              disabled={name === 'Changed' && !count}
              onClick={() => setPicked(name)}
            >
              {name}
              {name === 'Changed' && count ? <span className="count">{count}</span> : null}
            </GlassBoardButton>
          ))}
        </div>
      ) : null}
      {grouped(filtered(contexts, filter, list.changedIds)).map(({ group, rows }) => {
        const settings = <SettingRows list={list} contexts={rows} compared={compared} />;
        if (group === undefined)
          return (
            <div className="host" key="">
              {settings}
            </div>
          );
        return (
          <GlassDevControlGroup key={group} label={group} showLabel={false}>
            <h3 className="cap">{group}</h3>
            {settings}
          </GlassDevControlGroup>
        );
      })}
    </>
  );
}

/** The rows of these settings of a list, each with its way back once it is changed. */
export function SettingRows({ list, contexts, compared }: RowsProps) {
  const { session } = useEditorShell().editor;
  return contexts.map((context) => {
    const { control, prefab, targets } = context;
    return (
      <SettingRow
        /* A drag belongs to the thing it began on, so another thing gets another row. */
        key={`${control.id} ${control.scope === 'instance' ? targets : prefab}`}
        context={context}
        disabled={isLocked(session)}
        changed={list.changedIds.has(control.id)}
        shipped={list.shipped.get(control.id)}
        onReset={() => list.reset(control.id)}
        resetDisabled={list.disabled}
        compared={compared?.get(control.id)}
      />
    );
  });
}
