import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cleanLine, textOf, withLine, type ChangedLines } from '@ogm/design-log/browser';

import { CatalogueSearch, GlassDevPanelActions } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import type { ControlContext } from '../control-context';
import { hasInput, heldValues, isLocked, isSame, withValues } from '../settings/control-inputs';
import { ListProblems, SettingsList } from '../settings/SettingsList';
import { useDraft } from '../settings/use-draft';
import { EditorIcon, useEditorControls, useEditorShell, type EditorPanelProps } from '../shell';
import { useKeyboardRoom, useMeasuredKeyboard } from '../words/keyboard-room';
import { LineField, LineList, Speakers } from '../words/LineList';
import { lineGroups, lineRows, narrowedName, slotsOf, speakersOf, type LineRow } from '../words/lines';
import { narrow, useNarrowed } from '../words/narrowed';
import { useLines } from '../words/use-lines';

/** Somebody who stops to think still has one Undo for a line, and a closed page loses no more than this. */
const REST_MS = 5_000;

/** The texts a player reads, changed in place (issue 4457, prototypes/ui/editor-words). */
export default function Words({ category, subcategory }: EditorPanelProps<'controls'>) {
  const { controls, editor, sessionStore, size } = useEditorShell();
  const declared = subcategory.controls.flatMap((id) => controls.find((control) => control.id === id) ?? []);
  const control = declared.find(({ widget }) => widget.kind === 'lines')!;
  const list = useEditorControls([control.id]);
  const context = list.contexts[0]!;
  const changed = context.value as ChangedLines;
  const shipped = list.shipped.get(control.id) as ChangedLines;
  const lines = useLines(Object.keys(changed));
  const rows = lineRows(lines, changed, shipped);

  const [words, setWords] = useState('');
  const narrowed = useNarrowed(rows);
  const [open, setOpen] = useState<{ id: string; focus: boolean }>();
  const panel = useRef<HTMLDivElement>(null);
  const back = useRef<string>(undefined);
  const [writing, setWriting] = useState(false);
  useMeasuredKeyboard(writing);
  const keyboard = useKeyboardRoom(({ room }) => room);
  const disabled = isLocked(editor.session);

  const lineIn = (id: string) => panel.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"]`);
  /* The line that is being written is in sight, above the keyboard as well. */
  useEffect(() => {
    if (open) lineIn(open.id)?.scrollIntoView?.({ block: keyboard ? 'start' : 'nearest' });
  }, [open, keyboard]);
  /* Who wrote with the keys goes on from the same line. */
  useEffect(() => {
    if (open || back.current === undefined) return;
    lineIn(back.current)?.querySelector('button')?.focus();
    back.current = undefined;
  }, [open]);

  /* On a low phone the panel opens at the search. Until the game has answered there is nothing to scroll past. */
  const asked = useRef<HTMLDivElement>(null);
  const isLow = size === 'landscape' && lines !== undefined;
  useLayoutEffect(() => {
    const box = isLow && asked.current?.closest('.scr');
    if (box) box.scrollTop += asked.current!.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }, [isLow]);

  /** Every change is the whole set, so it starts from what the design holds at that moment. */
  const held = () => heldValues(context, sessionStore.getState().doc)[0] as ChangedLines;
  const keep = ({ id, own, speaker }: LineRow, text: string) => {
    const next = withLine(held(), id, text, own, speaker);
    /* Back at what players have it is the same entry, also where that has another speaker or none. */
    const before = shipped[id];
    const value = before !== undefined && textOf(before) === textOf(next[id]) ? { ...next, [id]: before } : next;
    if (isSame(value, held())) return;
    /* Nothing is changed any more: then the game has nothing of its own to save either. */
    if (isSame(value, shipped) && !list.disabled) return list.reset(control.id);
    editor.onCommand({ op: 'set', control: control.id, targets: context.targets, value });
  };
  const groups = lineGroups(rows, words, narrowed);
  /* Their first line opens, without the keyboard: it would cover who was tapped. */
  const first = useRef<string>(undefined);
  first.current = narrowed && groups[0]?.rows[0]?.id;
  useEffect(() => {
    setOpen(first.current === undefined ? undefined : { id: first.current, focus: false });
  }, [narrowed]);
  /* A chip may have settings and buttons beside its texts. Their list takes back and saves the texts as well. */
  const { actions, presets } = subcategory;
  const hasSettings = declared.some(hasInput);
  const hasOthers = declared.length > 1 || Boolean(actions?.length || presets?.length);
  return (
    <>
      <div className="asked" ref={asked}>
        <CatalogueSearch
          value={words}
          onChange={setWords}
          searchLabel="Find a line"
          placeholder="Find"
          clearLabel="Clear"
          dictates={false}
          className="gf search finding"
          buttonClassName="fb ic"
          icon={<EditorIcon name="search" size={18} />}
        />
      </div>
      <Speakers
        names={speakersOf(rows)}
        picked={narrowedName(rows, narrowed)}
        onPick={(speaker) => narrow(speaker === undefined ? undefined : { speaker })}
      />
      {/* On a low phone all of the panel scrolls, and this with it. */}
      <div className={size === 'landscape' ? 'host' : 'scr'}>
        <div
          className="talks"
          ref={panel}
          onFocus={({ target }) => setWriting(target instanceof HTMLTextAreaElement)}
          onBlur={() => setWriting(false)}
        >
          <ListProblems list={list} />
          <LineList
            groups={groups}
            open={open?.id}
            disabled={disabled}
            onOpen={({ id }) => setOpen({ id, focus: true })}
            onReset={(row) => {
              /* Its button goes, and the keys go on from the line. */
              lineIn(row.id)?.querySelector('button')?.focus();
              keep(row, row.before);
            }}
          >
            {(row, by) => (
              <OpenLine
                key={row.id}
                {...{ row, by, context, held, disabled }}
                focus={open?.focus === true}
                keep={(text) => keep(row, text)}
                onDone={() => {
                  back.current = row.id;
                  setOpen(undefined);
                }}
              />
            )}
          </LineList>
          {words && !groups.length ? <div className="nothing">Nothing found</div> : null}
        </div>
        {/* Where every list has them. One of settings below brings its own, for the texts as well. */}
        {list.changedIds.size && !hasSettings ? (
          <div className="beyond">
            <div className="set">
              <GlassDevPanelActions {...list.actions} />
            </div>
          </div>
        ) : null}
        {hasOthers ? (
          <SettingsList
            id={`${category.id}/${subcategory.id}`}
            controls={subcategory.controls}
            actions={actions}
            presets={presets}
          />
        ) : null}
      </div>
    </>
  );
}

/** The line being written. The running game shows every letter; it is saved once, when the person leaves it. */
function OpenLine({
  row,
  by,
  context,
  held,
  disabled,
  focus,
  keep,
  onDone,
}: {
  row: LineRow;
  by?: string;
  context: ControlContext;
  held(): ChangedLines;
  disabled: boolean;
  focus: boolean;
  keep(text: string): void;
  onDone(): void;
}) {
  const { editor, size } = useEditorShell();
  const keyboard = useKeyboardRoom(({ room }) => room);
  const { widget } = context.control;
  const max = widget.kind === 'lines' ? widget.maxLength : 0;
  const clean = (text: unknown) => cleanLine(String(text), max);
  const draft = useDraft({
    isSaved: (text) => isSame(withLine(held(), row.id, clean(text), row.own, row.speaker), held()),
    save: (text) => keep(clean(text)),
    preview: (text) =>
      withValues(context, editor.session.doc, {
        [context.control.id]: withLine(held(), row.id, clean(text), row.own, row.speaker),
      }),
    restMs: REST_MS,
  });
  const text = draft.draft ? String(draft.draft.value) : row.text;
  const show = () =>
    void editor.frame?.showLine?.(row.id)?.then(
      (shown) => shown.ok || pushToast(shown.reason),
      /* A game that is starting again shows nothing. */
      () => undefined,
    );
  const isChanged = row.changed || (draft.draft !== undefined && clean(text) !== row.text);
  return (
    <div
      className="host"
      onBlur={({ currentTarget, relatedTarget }) => {
        if (!currentTarget.contains(relatedTarget)) draft.row.onBlur();
      }}
    >
      <LineField
        text={text}
        max={max}
        slots={slotsOf(row)}
        by={keyboard ? undefined : by}
        rows={size === 'portrait' ? 3 : size === 'landscape' && keyboard ? 1 : 2}
        focus={focus}
        disabled={disabled}
        onText={draft.move}
        onDone={() => {
          draft.settle();
          onDone();
        }}
        onReset={isChanged ? () => draft.pick(row.before) : undefined}
        onShow={!row.gone && editor.frame?.supports?.('line.show') ? show : undefined}
      />
    </div>
  );
}
