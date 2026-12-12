import { useEffect, useMemo, useState, type ReactNode } from 'react';

import type { GameMenuAction } from '../../../app/GameMenu';
import { Icon } from '../../../components/Icon';
import {
  GlassButton,
  GlassDialog,
  GlassOrb,
  GlassPane,
  GlassSegmented,
  GlassSlider,
  GlassSwitch,
} from '../../../components/glass';
import {
  anyWeather,
  FOCUS_MODES,
  readable,
  setFocusMode,
  shaftWeathers,
  slidersFor,
  TABS,
  toggleShaftWeather,
  weathers,
  type Slider,
  type TabId,
} from './controls';
import { useHd2dDraft, type Hd2dPanelProps } from './useHd2dDraft';
import './hd2d-panel.css';

type Hd2dDraft = NonNullable<ReturnType<typeof useHd2dDraft>>;
type DetailsProps = {
  lighting: Hd2dDraft;
  canSave: boolean;
  disabled?: boolean;
  saveDisabled?: boolean;
};

export type LightingPanelOptions = Hd2dPanelProps & {
  details?: { onClose(): void };
};

export function useLightingMenu(enabled: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);
  const actions = useMemo<GameMenuAction[]>(
    () =>
      enabled
        ? [
            {
              id: 'lighting-details',
              label: 'Detailed lighting',
              icon: 'sun',
              onSelect: () => setOpen(true),
            },
          ]
        : [],
    [enabled],
  );
  return { actions, details: enabled && open ? { onClose: () => setOpen(false) } : undefined };
}

/** Detailed lighting tool retained for edit sessions that cannot mount the panel rail. */
export function Hd2dPanel({
  details,
  hideLauncher = false,
  ...props
}: LightingPanelOptions & { hideLauncher?: boolean }) {
  const [open, setOpen] = useState(false);
  const lighting = useHd2dDraft(props);
  if (!lighting) return null;
  const canSave = props.onSave !== undefined;

  return (
    <div className="hd2d-layer">
      {!hideLauncher && (
        <>
          <GlassOrb
            className="hd2d-toggle"
            aria-label="Lighting"
            pressed={open}
            aria-controls="hd2d-panel"
            onClick={() => setOpen((was) => !was)}
          >
            <Icon name="sun" />
          </GlassOrb>
          <GlassPane
            strong
            role="region"
            id="hd2d-panel"
            className="hd2d-panel"
            hidden={!open || !!details}
            aria-label="Lighting"
          >
            <Hd2dFields lighting={lighting} canSave={canSave} />
          </GlassPane>
        </>
      )}
      {details && <Hd2dDetails lighting={lighting} canSave={canSave} onClose={details.onClose} />}
    </div>
  );
}

export function Hd2dDetails({ onClose, ...props }: DetailsProps & { onClose(): void }) {
  return (
    <GlassDialog title="Detailed lighting" className="hd2d-details" onClose={onClose}>
      <GlassOrb size="sm" className="hd2d-details-close" aria-label="Close detailed lighting" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <Hd2dFields {...props} />
    </GlassDialog>
  );
}

function Hd2dFields({ lighting, canSave, disabled, saveDisabled }: DetailsProps) {
  const [tab, setTab] = useState<TabId>('shafts');
  const { draft, weather, push, toggleClouds, toggleShafts, revert, save, changed, saving, error } = lighting;
  const shafts = draft.lighting.shafts;
  const clouds = draft.lighting.clouds;
  const offered = weathers(draft, weather);
  const allowed = shaftWeathers(draft);

  return (
    <fieldset className="hd2d-fields" disabled={disabled || saving}>
      {error && (
        <p className="hd2d-error" role="alert">
          {error}
        </p>
      )}
      <div className="hd2d-tabs">
        <div className="hd2d-tablist">
          <GlassSegmented
            label="Lighting controls"
            value={tab}
            options={TABS.map((entry) => ({
              value: entry.id,
              label: <Icon name={entry.icon} />,
              ariaLabel: entry.label,
            }))}
            onValueChange={(value) => setTab(value as TabId)}
          />
        </div>
        <GlassOrb
          size="sm"
          className="hd2d-reset"
          aria-label="Reset lighting"
          disabled={!changed || saving}
          onClick={revert}
        >
          <Icon name="replay" />
        </GlassOrb>
        {canSave && (
          <GlassOrb
            size="sm"
            className="hd2d-save"
            aria-label="Save lighting"
            disabled={!changed || saving || saveDisabled}
            onClick={() => void save()}
          >
            <Icon name="check" />
          </GlassOrb>
        )}
      </div>
      <div className="hd2d-body" role="group" aria-label={TABS.find((entry) => entry.id === tab)!.label}>
        {tab === 'shafts' && <Switch label="Sun shafts" on={shafts !== undefined} onChange={toggleShafts} />}
        {tab === 'clouds' && <Switch label="Cloud shadows" on={clouds !== undefined} onChange={toggleClouds} />}
        {tab === 'focus' && (
          <Chips label="Focus">
            {FOCUS_MODES.map((mode) => (
              <Chip
                key={mode.id}
                label={mode.label}
                pressed={draft.focus.mode === mode.id}
                onPress={() => push(setFocusMode(draft, mode.id))}
              />
            ))}
          </Chips>
        )}
        {tab === 'weather' && (
          <>
            <Chips label="Preview">
              {offered.map((name) => (
                <Chip key={name} label={readable(name)} pressed={weather === name} onPress={() => push(draft, name)} />
              ))}
            </Chips>
            {shafts && (
              <Chips label="Shafts in">
                <Chip label="Any" pressed={allowed === undefined} onPress={() => push(anyWeather(draft))} />
                {offered.map((name) => (
                  <Chip
                    key={name}
                    label={readable(name)}
                    pressed={allowed?.includes(name) ?? false}
                    onPress={() => push(toggleShaftWeather(draft, name, offered))}
                  />
                ))}
              </Chips>
            )}
          </>
        )}
        {slidersFor(tab, draft).map((control) => (
          <Range key={control.id} control={control} onChange={(value) => push(control.set(draft, value))} />
        ))}
      </div>
    </fieldset>
  );
}

function Range({ control, onChange }: { control: Slider; onChange(value: number): void }) {
  return (
    <label className="hd2d-range">
      <span>{control.label}</span>
      <output>{control.shown}</output>
      <GlassSlider
        aria-label={control.label}
        min={control.min}
        max={control.max}
        step={control.step}
        value={control.value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <label className="hd2d-switch">
      <span>{label}</span>
      <GlassSwitch aria-label={label} checked={on} onCheckedChange={onChange} />
    </label>
  );
}

function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hd2d-chips" role="group" aria-label={label}>
      <span className="hd2d-chips-label">{label}</span>
      {children}
    </div>
  );
}

function Chip({ label, pressed, onPress }: { label: string; pressed: boolean; onPress(): void }) {
  return (
    <GlassButton size="sm" className="hd2d-chip" pressed={pressed} onClick={onPress}>
      {label}
    </GlassButton>
  );
}
