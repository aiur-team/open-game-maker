import { useId, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { GlassButton, GlassOrb, GlassPane } from './Glass';
import { GlassControlReset } from './GlassForms';
import { GlassEditorPickIcon, type EditorPickId } from './GlassEditorPickIcon';
import './glass-dev-panel.css';

type DevPanelActionsProps = {
  onRevert(): void;
  onSave(): void;
  revertDisabled?: boolean;
  saveDisabled?: boolean;
  revertLabel?: string;
  saveLabel?: string;
};

export function GlassDevPanelActions({
  onRevert,
  onSave,
  revertDisabled,
  saveDisabled,
  revertLabel = 'Revert',
  saveLabel = 'Save as default',
}: DevPanelActionsProps) {
  return (
    <footer className="ogm-dev-panel-actions">
      <GlassButton tone="ghost" size="sm" onClick={onRevert} disabled={revertDisabled}>
        {revertLabel}
      </GlassButton>
      <GlassButton tone="go" size="sm" onClick={onSave} disabled={saveDisabled}>
        {saveLabel}
      </GlassButton>
    </footer>
  );
}

type DevPanelProps = Partial<Omit<DevPanelActionsProps, 'revertDisabled'>> & {
  title: string;
  changed?: number;
  children: ReactNode | ((expanded: boolean) => ReactNode);
  saving?: boolean;
  error?: string;
  headerControls?: ReactNode;
  footer?: ReactNode;
  layout?: 'default' | 'map' | 'arena' | 'visuals';
  sideControls?: ReactNode;
  showCollapse?: boolean;
  className?: string;
  ref?: Ref<HTMLDivElement>;
  onCollapse?(): void;
};

export function GlassDevPanel({
  title,
  changed = 0,
  children,
  saving = false,
  error,
  headerControls,
  footer,
  layout,
  sideControls,
  showCollapse = true,
  className,
  ref,
  saveDisabled,
  onRevert,
  onSave,
  onCollapse,
  ...actions
}: DevPanelProps) {
  const [open, setOpen] = useState(true);
  const expanded = !showCollapse || open;
  const bodyId = useId();
  const inactive = changed === 0 || saving;
  return (
    <>
      <GlassPane
        strong
        ref={ref}
        role="region"
        className={['ogm-dev-panel', layout && `ogm-dev-panel-${layout}`, className].filter(Boolean).join(' ')}
        aria-label={title}
        data-expanded={expanded}
        data-layout={layout}
      >
        <header className="ogm-dev-panel-header">
          <h2>{title}</h2>
          {changed > 0 && (
            <span className="ogm-dev-panel-count" aria-label={`${changed} changed`}>
              {changed}
            </span>
          )}
          {headerControls}
          {showCollapse && (
            <GlassOrb
              size="sm"
              aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
              aria-expanded={expanded}
              aria-controls={bodyId}
              onClick={() => {
                if (expanded) onCollapse?.();
                setOpen((previous) => !previous);
              }}
            >
              <Chevron up={!expanded} />
            </GlassOrb>
          )}
        </header>
        <div id={bodyId} className="ogm-dev-panel-content" hidden={!expanded}>
          <div className="ogm-dev-panel-body">
            {error && <p role="alert">{error}</p>}
            {typeof children === 'function' ? children(expanded) : children}
          </div>
          {footer != null ? (
            <footer className="ogm-dev-panel-actions">{footer}</footer>
          ) : (
            onRevert &&
            onSave && (
              <GlassDevPanelActions
                {...actions}
                onRevert={onRevert}
                onSave={onSave}
                revertDisabled={inactive}
                saveDisabled={inactive || saveDisabled}
              />
            )
          )}
        </div>
      </GlassPane>
      {expanded && sideControls}
    </>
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
  showChevron = true,
  showLabel = true,
}: {
  label: string;
  children: ReactNode;
  showChevron?: boolean;
  showLabel?: boolean;
}) {
  return (
    <section className="ogm-dev-control-group" aria-label={label}>
      {showLabel ? (
        <h3>
          {label}
          {showChevron && <Chevron size={16} />}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

export function GlassDevControl({
  label,
  changed = false,
  reset,
  children,
}: {
  label: string;
  changed?: boolean;
  reset?: ComponentProps<typeof GlassControlReset>;
  children: ReactNode;
}) {
  return (
    <div className="ogm-dev-control" data-changed={changed || undefined}>
      <span className="ogm-dev-control-label">{label}</span>
      {children}
      {changed && reset && <GlassControlReset {...reset} />}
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

const pickLabels: Record<EditorPickId, string> = {
  map: 'Map',
  arena: 'Arena',
  visuals: 'Visuals',
  characters: 'Characters',
  tuning: 'Tuning',
  audio: 'Audio',
  chat: 'Chat',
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
      data-editor-pick={id}
      aria-label={label}
      pressed={selected}
      onClick={onClick}
    >
      <GlassEditorPickIcon id={id} />
    </GlassOrb>
  );
}
