import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { GlassButton, GlassOrb, GlassPane } from './Glass';
import { GlassControlReset } from './GlassForms';
import { GlassEditorPickIcon, type EditorPickId } from './GlassEditorPickIcon';
import './glass-dev-panel.css';

type DevPanelActionsProps = {
  onRevert(): void;
  /** Left out, there is no save button. */
  onSave?(): void;
  revertDisabled?: boolean;
  saveDisabled?: boolean;
  saveDisabledReason?: string;
  revertLabel?: string;
  saveLabel?: string;
};

export function GlassDevPanelActions({
  onRevert,
  onSave,
  revertDisabled,
  saveDisabled,
  saveDisabledReason,
  revertLabel = 'Revert',
  saveLabel = 'Save as default',
}: DevPanelActionsProps) {
  return (
    <footer className="ogm-dev-panel-actions">
      <GlassButton tone="ghost" size="sm" onClick={onRevert} disabled={revertDisabled}>
        {revertLabel}
      </GlassButton>
      {onSave ? (
        <GlassButton
          tone="go"
          size="sm"
          onClick={onSave}
          disabled={saveDisabled || Boolean(saveDisabledReason)}
          title={saveDisabledReason}
        >
          {saveLabel}
        </GlassButton>
      ) : null}
    </footer>
  );
}

/** A panel without onRevert (such as the read-only UI library) has no action footer. */
type DevPanelProps = Omit<DevPanelActionsProps, 'revertDisabled' | 'onRevert'> &
  Partial<Pick<DevPanelActionsProps, 'onRevert'>> & {
    title: string;
    changed: number;
    children: ReactNode | ((expanded: boolean) => ReactNode);
    saving?: boolean;
    error?: string;
    headerControls?: ReactNode;
    className?: string;
    onCollapse?(): void;
  };

export function GlassDevPanel({
  title,
  changed,
  children,
  saving = false,
  error,
  headerControls,
  className,
  saveDisabled,
  onCollapse,
  onRevert,
  onSave,
  ...actions
}: DevPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const bodyId = useId();
  const inactive = changed === 0 || saving;
  return (
    <GlassPane
      strong
      role="region"
      className={['ogm-dev-panel', className].filter(Boolean).join(' ')}
      aria-label={title}
    >
      <header className="ogm-dev-panel-header dp-hd">
        <h2>{title}</h2>
        {changed > 0 && (
          <span className="ogm-dev-panel-count" aria-label={`${changed} changed`}>
            {changed}
          </span>
        )}
        {headerControls}
        <GlassOrb
          size="sm"
          aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => {
            if (expanded) onCollapse?.();
            setExpanded(!expanded);
          }}
        >
          <Chevron up={!expanded} />
        </GlassOrb>
      </header>
      <div id={bodyId} className="ogm-dev-panel-content" hidden={!expanded}>
        <div className="ogm-dev-panel-body dp-body">
          {error && <p role="alert">{error}</p>}
          {typeof children === 'function' ? children(expanded) : children}
        </div>
        {onRevert ? (
          <GlassDevPanelActions
            {...actions}
            onRevert={onRevert}
            onSave={onSave}
            revertDisabled={inactive}
            saveDisabled={inactive || saveDisabled}
          />
        ) : null}
      </div>
    </GlassPane>
  );
}

function Chevron({ size = 18, up = false }: { size?: number; up?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
    </svg>
  );
}

export function GlassDevControlGroup({
  label,
  children,
  showLabel = true,
}: {
  label: string;
  children: ReactNode;
  showLabel?: boolean;
}) {
  return (
    <section className="ogm-dev-control-group" aria-label={label}>
      {showLabel ? (
        <h3>
          {label}
          <Chevron size={16} />
        </h3>
      ) : null}
      {children}
    </section>
  );
}

export function GlassDevControl({
  label,
  note,
  icon,
  changed = false,
  compared,
  reset,
  children,
}: {
  label: string;
  /** When a change shows, if not at once. */
  note?: string;
  /** Stands before the label. */
  icon?: ReactNode;
  changed?: boolean;
  /** It shows the saved value in place of the changed one for now. */
  compared?: boolean;
  reset?: ComponentProps<typeof GlassControlReset>;
  children: ReactNode;
}) {
  return (
    <div className="ogm-dev-control" data-changed={changed || undefined} data-compared={compared || undefined}>
      {icon}
      <span className="ogm-dev-control-label">
        {label}
        {note ? <small>{note}</small> : null}
      </span>
      {children}
      {changed && !compared && reset && <GlassControlReset {...reset} />}
    </div>
  );
}

export function GlassDevSwatches({
  label,
  value,
  options,
  onValueChange,
  disabled,
}: {
  label: string;
  value?: string;
  options: readonly ({ value: string; label: string } & (
    { color: string; spectrum?: never } | { spectrum: true; color?: never }
  ))[];
  onValueChange(value: string): void;
  disabled?: boolean;
}) {
  return (
    <div className="ogm-dev-swatches" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.label}
          aria-pressed={option.value === value}
          disabled={disabled}
          data-spectrum={option.spectrum}
          style={option.color ? { backgroundColor: option.color } : undefined}
          onClick={() => onValueChange(option.value)}
        />
      ))}
    </div>
  );
}

export function GlassDevAction({
  icon,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof GlassButton>, 'size'> & { icon?: ReactNode }) {
  return (
    <GlassButton {...props} size="sm" className={['ogm-dev-action', className].filter(Boolean).join(' ')}>
      {icon}
      {children}
    </GlassButton>
  );
}

export function GlassEditorPicks({
  children,
  label = 'Editor panels',
  orientation = 'vertical',
  className,
}: {
  children: ReactNode;
  label?: string;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}) {
  return (
    <GlassPane
      className={['ogm-editor-picks', className].filter(Boolean).join(' ')}
      data-orientation={orientation}
      role="navigation"
      aria-label={label}
    >
      {children}
    </GlassPane>
  );
}

export const pickLabels: Record<EditorPickId, string> = {
  map: 'Map',
  arena: 'Arena',
  visuals: 'Visuals',
  characters: 'Characters',
  tuning: 'Tuning',
  audio: 'Audio',
  chat: 'Chat',
  ui: 'UI',
  settings: 'Settings',
};

export function GlassEditorPick({
  id,
  label = pickLabels[id],
  selected,
  className,
  onClick,
  ...props
}: Omit<ComponentProps<typeof GlassOrb>, 'id' | 'aria-label' | 'pressed' | 'children' | 'tone' | 'size' | 'badge'> & {
  id: EditorPickId;
  label?: string;
  selected?: boolean;
}) {
  return (
    <GlassOrb
      {...props}
      className={['ogm-editor-pick', className].filter(Boolean).join(' ')}
      aria-label={label}
      pressed={selected}
      onClick={onClick}
    >
      <GlassEditorPickIcon id={id} />
    </GlassOrb>
  );
}
