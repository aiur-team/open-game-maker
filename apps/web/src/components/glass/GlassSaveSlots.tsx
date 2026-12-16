import { useEffect, useId, type ComponentPropsWithoutRef, type ReactNode } from 'react';

import { FocusZone, useFocusable } from '../../lib/input';
import { GlassButton, GlassOrb, GlassRow } from './Glass';
import { GlassTag } from './GlassChrome';
import { GlassDialog } from './GlassDialog';
import './glass-save-slots.css';

type Action = { label: string; disabled?: boolean; run: () => void };

function useControlFocus(enabled: boolean) {
  const { ref, focusSelf } = useFocusable({
    focusable: enabled,
    onEnterPress: () => {
      if (enabled) ref.current?.click();
    },
  });
  const onFocus = () => {
    if (enabled) focusSelf();
  };
  return { ref, onFocus };
}

function SaveIcon({ name }: { name: 'back' | 'close' | 'save' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'save' ? 2 : 2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'back' && <path d="M15 5l-7 7 7 7" />}
      {name === 'close' && <path d="M6 6l12 12M18 6 6 18" />}
      {name === 'save' && <path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5M12 11v8m-3-5 3-3 3 3" />}
    </svg>
  );
}

function SaveSheetHeading({
  title,
  titleId,
  onBack,
  onClose,
  busy,
}: {
  title: string;
  titleId: string;
  onBack?(): void;
  onClose(): void;
  busy?: boolean;
}) {
  const back = useControlFocus(Boolean(onBack));
  const close = useControlFocus(true);
  const navigationRef = onBack ? back.ref : close.ref;
  useEffect(() => {
    navigationRef.current?.focus();
  }, [navigationRef]);
  useEffect(() => {
    // The action that started the write or restore becomes disabled during the transaction.
    if (busy) navigationRef.current?.focus();
  }, [busy, navigationRef]);

  return (
    <header className="ogm-save-header" data-part="header">
      {onBack && (
        <GlassOrb {...back} size="sm" aria-label="Back" aria-disabled={busy || undefined} onClick={onBack}>
          <SaveIcon name="back" />
        </GlassOrb>
      )}
      <h2 id={titleId}>{title}</h2>
      <GlassOrb {...close} size="sm" aria-label="Close" aria-disabled={busy || undefined} onClick={onClose}>
        <SaveIcon name="close" />
      </GlassOrb>
    </header>
  );
}

export function GlassSaveSheet({
  title,
  onBack,
  onClose,
  onEscape = onBack ?? onClose,
  busy,
  contentSized,
  className,
  backdropClassName,
  children,
}: {
  title: string;
  onBack?(): void;
  onClose(): void;
  onEscape?(): void;
  busy?: boolean;
  contentSized?: boolean;
  className?: string;
  backdropClassName?: string;
  children: ReactNode;
}) {
  const focusId = useId();
  return (
    <FocusZone id={focusId} boundary>
      <GlassDialog
        title={title}
        className={['ogm-save-sheet', onBack && 'ogm-save-detail', contentSized && 'ogm-save-content', className]
          .filter(Boolean)
          .join(' ')}
        backdropClassName={['ogm-save-shade', backdropClassName].filter(Boolean).join(' ')}
        inline
        part="panel"
        onClose={() => {
          if (!busy) onEscape();
        }}
        heading={(titleId) => (
          <SaveSheetHeading title={title} titleId={titleId} onBack={onBack} onClose={onClose} busy={busy} />
        )}
      >
        <div aria-busy={busy || undefined} className="ogm-save-body">
          {children}
        </div>
      </GlassDialog>
    </FocusZone>
  );
}

export function GlassSaveButton({
  children,
  disabled,
  spatial,
  ...props
}: ComponentPropsWithoutRef<typeof GlassButton> & { spatial?: boolean }) {
  const focus = useControlFocus(Boolean(spatial && !disabled));
  return (
    <GlassButton {...props} {...focus} className="ogm-save-action" size="sm" disabled={disabled}>
      {children}
    </GlassButton>
  );
}

function LoadButton({ action, spatial }: { action: Action; spatial?: boolean }) {
  return (
    <GlassSaveButton
      spatial={spatial}
      tone="go"
      aria-label={action.label}
      disabled={action.disabled}
      onClick={action.run}
    >
      Load
    </GlassSaveButton>
  );
}

function SavePreview({ thumbnail }: { thumbnail?: string }) {
  if (!thumbnail) return null;
  return (
    <>
      <img className="ogm-save-shot" src={thumbnail} alt="" draggable={false} />
      <span className="ogm-save-fade" aria-hidden="true" />
    </>
  );
}

export function GlassSaveEntry({
  title,
  detail,
  thumbnail,
  action,
}: {
  title: ReactNode;
  detail?: ReactNode;
  thumbnail?: string;
  action?: ReactNode;
}) {
  return (
    <GlassRow className="ogm-save-history-row ogm-save-entry" data-thumbnail={thumbnail ? true : undefined}>
      <SavePreview thumbnail={thumbnail} />
      <div className="ogm-save-copy">
        <span className="ogm-save-title">{title}</span>
        {detail !== undefined && <span className="ogm-save-meta">{detail}</span>}
      </div>
      {action}
    </GlassRow>
  );
}

export function GlassSaveSlot({
  thumbnail,
  title,
  detail,
  status,
  state,
  open,
  save,
  load,
  expanded,
  spatial,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'title'> & {
  thumbnail?: string;
  title: ReactNode;
  detail?: ReactNode;
  status?: string;
  state?: 'empty' | 'unavailable';
  open?: Action;
  save: Action;
  load?: Action;
  expanded?: boolean;
  spatial?: boolean;
}) {
  const openFocus = useControlFocus(Boolean(spatial && open && !open.disabled));
  const saveFocus = useControlFocus(Boolean(spatial && !save.disabled));
  return (
    <GlassRow
      {...props}
      className="ogm-save-slot"
      data-state={state}
      data-expanded={expanded || undefined}
      data-thumbnail={thumbnail ? true : undefined}
    >
      <SavePreview thumbnail={thumbnail} />
      {open && (
        <GlassButton
          {...openFocus}
          className="ogm-save-open"
          tone="ghost"
          shape="card"
          aria-label={open.label}
          disabled={open.disabled}
          onClick={open.run}
        />
      )}
      <div className="ogm-save-slot-info">
        <div className="ogm-save-copy">
          <span className="ogm-save-title">{title}</span>
          <span className="ogm-save-detail-line">
            {detail != null && <span className="ogm-save-meta">{detail}</span>}
            {status && <GlassTag className="ogm-save-status">{status}</GlassTag>}
          </span>
        </div>
      </div>
      <div className="ogm-save-actions">
        {expanded ? (
          <GlassButton
            {...saveFocus}
            className="ogm-save-action"
            size="sm"
            aria-label={save.label}
            disabled={save.disabled}
            onClick={save.run}
          >
            Save here
          </GlassButton>
        ) : (
          <GlassOrb {...saveFocus} size="sm" aria-label={save.label} disabled={save.disabled} onClick={save.run}>
            <SaveIcon name="save" />
          </GlassOrb>
        )}
        {load && <LoadButton action={load} spatial={spatial} />}
      </div>
    </GlassRow>
  );
}

export function GlassSaveHistory({
  entries,
  spatial,
}: {
  entries: readonly { id: number; title: ReactNode; detail: ReactNode; load: Action; thumbnail?: string }[];
  spatial?: boolean;
}) {
  if (entries.length === 0) return null;
  return (
    <section className="ogm-save-history" data-part="earlier" aria-label="Earlier revisions">
      <h3>
        Earlier <GlassTag className="ogm-save-count">{entries.length}</GlassTag>
      </h3>
      <div className="ogm-save-history-list">
        {entries.map(({ id, title, detail, load, thumbnail }) => (
          <GlassRow className="ogm-save-history-row" key={id} data-thumbnail={thumbnail ? true : undefined}>
            <SavePreview thumbnail={thumbnail} />
            <div className="ogm-save-copy">
              <span className="ogm-save-title">{title}</span>
              <span className="ogm-save-meta">{detail}</span>
            </div>
            <LoadButton action={load} spatial={spatial} />
          </GlassRow>
        ))}
      </div>
    </section>
  );
}
