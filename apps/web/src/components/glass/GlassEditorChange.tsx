import type { ReactNode, Ref } from 'react';
import { focusFirstControl, FocusZone } from '../../lib/input';
import './glass-editor-change.css';

/** Where EditorReviewLoop.dc.html stands the creator's change: over the editor's message bar. */
export function GlassEditorChange({
  zone,
  reviewing,
  open,
  pressable,
  dockRef,
  children,
}: {
  /** The shoulder buttons' name for the open request, or the card with buttons. */
  zone: string;
  /** An open request has this place; without one it is the working step's. */
  reviewing: boolean;
  /** Unfolded, it has the message bar's place. */
  open: boolean;
  /** Without a request the card has something to press. */
  pressable?: boolean;
  dockRef: Ref<HTMLDivElement>;
  children?: ReactNode;
}) {
  return (
    <div
      className="ogm-board editor-change"
      data-reviewing={reviewing || undefined}
      data-open={open || undefined}
      onFocus={focusFirstControl}
    >
      <FocusZone id={zone} focusable={reviewing || !!pressable}>
        <div ref={dockRef} />
        {!reviewing && children}
      </FocusZone>
    </div>
  );
}

/** The board's working step: what is being made, its stage, how far it is and how long it still takes. */
export function GlassEditorWorking({
  title,
  stage,
  percent,
  time,
}: {
  title: string;
  stage: string;
  percent?: number;
  time?: string;
}) {
  return (
    <section className="pane strong rl" aria-label="Your change">
      <div className="rl-hd">
        <span className="pill work">Working</span>
        <b>{title}</b>
      </div>
      <div className="rl-stage">
        <span className="sub" role="status">
          {stage}
        </span>
        {percent !== undefined && (
          <div
            className="bar thin"
            role="progressbar"
            aria-label="Preview progress"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <b style={{ width: `${percent}%` }} />
          </div>
        )}
        {time && <span className="sub">{time}</span>}
      </div>
    </section>
  );
}
