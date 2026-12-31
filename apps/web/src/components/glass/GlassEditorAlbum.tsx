import type { ReactNode } from 'react';

import { GlassBoardButton } from './GlassBoard';
import './glass-editor-album.css';

/**
 * A list in the editor's panel: a card with its name, what it is for, how many rows it has and one round button, such as
 * the pool of scenes (V2ScenePool.dc.html) or a place's music (V2CellarSound.dc.html). Its rows are `GlassEditorTrack`s;
 * several albums stand in one `.ab-albums`.
 */
export function GlassEditorAlbum({
  label,
  note,
  count,
  action,
  children,
}: {
  label: string;
  note?: ReactNode;
  count?: number;
  /** The round button at the end of the head: a `gb round` board button. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="mgrp mcard ab-album" aria-label={label}>
      <div className="mpk ab-ahead">
        <span className="mt">
          <span className="h3">{label}</span>
          {note ? <span className="sub">{note}</span> : null}
        </span>
        {count === undefined ? null : <span className="cnt">{count}</span>}
        {action}
      </div>
      {children}
    </section>
  );
}

/** One row of a `GlassEditorAlbum`. */
export function GlassEditorTrack({
  art,
  name,
  label,
  current,
  dimmed,
  inside,
  action,
  onOpen,
  children,
}: {
  /** The square at the start: a `span.ab-art`, or a `button.ab-art` that plays. An icon over its picture goes in `.pp`. */
  art?: ReactNode;
  name: string;
  /** What pressing the row does, where its name does not say it. */
  label?: string;
  /** The row that is open or playing. A `plain` one looks like the others. */
  current?: boolean | 'plain';
  dimmed?: boolean;
  /** One of those that the row above stands for. */
  inside?: boolean;
  /** The round button at the end: a `gb round` board button. */
  action?: ReactNode;
  /** Makes the row itself a button. `art` and `action` stay their own buttons. */
  onOpen?(): void;
  /** Under the name: a waveform, or a line in `.ab-tsub`. */
  children?: ReactNode;
}) {
  const isCurrent = !!current || undefined;
  const middle = (
    <>
      <span className="ab-tname">{name}</span>
      {children}
    </>
  );
  return (
    <div
      className={dimmed ? 'ab-track dis' : inside ? 'ab-track in' : 'ab-track'}
      aria-current={isCurrent}
      data-plain={current === 'plain' || undefined}
    >
      {art}
      {onOpen ? (
        <GlassBoardButton className="ab-tmid" aria-label={label} aria-current={isCurrent} onClick={onOpen}>
          {middle}
        </GlassBoardButton>
      ) : (
        <div className="ab-tmid">{middle}</div>
      )}
      {action}
    </div>
  );
}
