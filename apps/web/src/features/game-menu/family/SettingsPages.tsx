import { useId, useState } from 'react';

import type { GameManifest, PlayerSettings } from '@ogm/contracts/browser';

import {
  GlassButton,
  GlassOrb,
  GlassPane,
  GlassPlayButton,
  GlassRow,
  GlassSegmented,
  GlassSelect,
  GlassSlider,
  GlassSwitch,
} from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { TextSizeSlider } from '../../settings/TextSizeSlider';
import { mappableActions } from '../../../routes/game/control-bindings';
import { assignableKey } from '../../../routes/game/control-keys';
import { snapOptionNumber } from '../../../routes/game/option-number';

type Options = Record<string, boolean | string | number>;

function keyName(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  return arrows[code] ?? code.replace(/^(Key|Digit)/u, '').replace(/^(Shift|Control|Alt)(Left|Right)$/u, '$1');
}

/** One row per action with its main and second key; tap a key, press the new one. */
export function ControlsPage({
  actions,
  defaults,
  bindings,
  reservedKeys,
  onChange,
  onReset,
}: {
  actions: GameManifest['inputs']['actions'];
  defaults?: Record<string, string>;
  bindings?: Record<string, string>;
  reservedKeys?: string[];
  onChange(bindings: Record<string, string>): void;
  onReset(): void;
}) {
  const [capturing, setCapturing] = useState<string>();
  if (!bindings || !Object.keys(bindings).length)
    return (
      <p className="mf-note">{Object.keys(actions).length ? 'Controls are set by this game.' : 'No controls listed'}</p>
    );
  const byAction = new Map<string, string[]>();
  for (const [code, action] of Object.entries(bindings))
    if (code !== 'Escape') byAction.set(action, [...(byAction.get(action) ?? []), code]);
  const columns = Math.max(2, ...[...byAction.values()].map((codes) => codes.length));
  const rows = mappableActions(actions, defaults ?? bindings).map(
    (action) => [action, byAction.get(action) ?? []] as const,
  );

  /* `slot` is the bound key being replaced, or the action name while it has no key yet. */
  const capture = (action: string, slot: string) => (event: React.KeyboardEvent) => {
    if (capturing !== slot) return;
    if (event.key === 'Tab') return setCapturing(undefined);
    event.preventDefault();
    event.stopPropagation();
    const next = event.code;
    if (next === 'Escape') return setCapturing(undefined);
    if (
      !next ||
      !assignableKey(next, reservedKeys) ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      next.length > 64 ||
      (next !== slot && next in bindings)
    )
      return;
    setCapturing(undefined);
    onChange(
      slot in bindings
        ? Object.fromEntries(Object.entries(bindings).map(([key, value]) => [key === slot ? next : key, value]))
        : { ...bindings, [next]: action },
    );
  };

  return (
    <>
      <div className="mf-binds-head" aria-hidden="true">
        <span>Action</span>
        <span>Main</span>
        <span>Second</span>
      </div>
      <div className="mf-rows">
        {rows.map(([action, codes]) => (
          <div key={action} className="mf-bind" role="group" aria-label={action}>
            <span>{action}</span>
            {Array.from({ length: columns }, (_, index) => {
              const code = codes[index];
              if (code === undefined && index > 0)
                return <span key={index} className="mf-key is-alt" aria-hidden="true" />;
              const slot = code ?? action;
              const listening = capturing === slot;
              const alt = index > 0 || code === undefined ? ' is-alt' : '';
              return (
                <button
                  key={index}
                  type="button"
                  className={`mf-key${alt}${listening ? ' is-listening' : ''}`}
                  aria-label={`${action}: ${listening ? 'press a key' : (code ?? 'no key')}`}
                  onClick={() => setCapturing(slot)}
                  onBlur={() => setCapturing(undefined)}
                  onKeyDown={capture(action, slot)}
                >
                  {listening ? '…' : code === undefined ? '+' : keyName(code)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <GlassButton block onClick={onReset}>
        Reset controls
      </GlassButton>
    </>
  );
}

export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <GlassSwitch
      className="mf-switch"
      checked={checked}
      aria-label={label}
      disabled={disabled}
      onCheckedChange={onChange}
    />
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  text,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  text: string;
  onChange(value: number): void;
}) {
  const id = useId();
  return (
    <GlassRow className="mf-ctl">
      <label htmlFor={id}>{label}</label>
      <GlassSlider
        id={id}
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          if (Number.isFinite(next)) onChange(next);
        }}
      />
      <output>{text}</output>
    </GlassRow>
  );
}

export function AccessibilityPage({
  settings,
  onChange,
}: {
  settings: PlayerSettings;
  onChange(patch: Partial<PlayerSettings>): void;
}) {
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const slider = (label: string, key: 'shakeStrength' | 'effectIntensity') => (
    <Slider
      label={label}
      min={0}
      max={1}
      step={0.1}
      value={settings[key] ?? 1}
      text={percent(settings[key] ?? 1)}
      onChange={(value) => onChange({ [key]: value })}
    />
  );
  const toggle = (label: string, key: 'reduceMotion' | 'reduceFlash') => (
    <GlassRow>
      <span>{label}</span>
      <Switch label={label} checked={settings[key] ?? false} onChange={(value) => onChange({ [key]: value })} />
    </GlassRow>
  );
  return (
    <div className="mf-rows">
      <TextSizeSlider value={settings.textScale} onChange={(textScale) => onChange({ textScale })} />
      {toggle('Reduce motion', 'reduceMotion')}
      {toggle('Reduce flashing', 'reduceFlash')}
      {slider('Screen shake', 'shakeStrength')}
      {slider('Effect intensity', 'effectIntensity')}
    </div>
  );
}

export function GameOptionsPage({
  options,
  values,
  onChange,
}: {
  options: NonNullable<GameManifest['gameOptions']>;
  values: Options;
  onChange(values: Options): void;
}) {
  const set = (id: string, value: boolean | string | number) => onChange({ ...values, [id]: value });
  return (
    <div className="mf-rows">
      {options.map((option) => {
        if (option.kind === 'toggle') {
          const value = values[option.id];
          return (
            <GlassRow key={option.id}>
              <span>{option.label}</span>
              <Switch
                label={option.label}
                checked={typeof value === 'boolean' ? value : option.default}
                onChange={(next) => set(option.id, next)}
              />
            </GlassRow>
          );
        }
        if (option.kind === 'choice')
          return (
            <GlassRow key={option.id} className="mf-ctl">
              <label htmlFor={`game-option-${option.id}`}>{option.label}</label>
              <GlassSelect
                id={`game-option-${option.id}`}
                aria-label={option.label}
                value={String(values[option.id] ?? option.default)}
                onChange={(event) => set(option.id, event.currentTarget.value)}
              >
                {option.choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </GlassSelect>
            </GlassRow>
          );
        const value = Number(values[option.id] ?? option.default);
        return (
          <Slider
            key={option.id}
            label={option.label}
            min={option.min}
            max={option.max}
            step={option.step}
            value={value}
            text={String(value)}
            onChange={(next) => set(option.id, snapOptionNumber(next, option.min, option.max, option.step))}
          />
        );
      })}
    </div>
  );
}

/**
 * The run-start sheet's options (#2187, approved design #2041 `menu=start`): one tile per option, choices as a
 * segmented row, numbers as a stepper, then Play.
 */
export function RunOptionsPage({
  options,
  values,
  onChange,
  onPlay,
  playRef,
}: {
  options: NonNullable<GameManifest['gameOptions']>;
  values: Options;
  onChange(values: Options): void;
  onPlay(): void;
  playRef?: React.Ref<HTMLButtonElement>;
}) {
  const set = (id: string, value: boolean | string | number) => onChange({ ...values, [id]: value });
  return (
    <div className="mf-opts">
      {options.map((option) => {
        if (option.kind === 'toggle') {
          const value = values[option.id];
          return (
            <GlassPane key={option.id} className="mf-optl is-toggle">
              <span>{option.label}</span>
              <Switch
                label={option.label}
                checked={typeof value === 'boolean' ? value : option.default}
                onChange={(next) => set(option.id, next)}
              />
            </GlassPane>
          );
        }
        if (option.kind === 'choice') {
          const value = String(values[option.id] ?? option.default);
          return (
            <GlassPane key={option.id} className="mf-optl">
              <span>{option.label}</span>
              <GlassSegmented
                label={option.label}
                value={value}
                options={option.choices}
                onValueChange={(next) => set(option.id, next)}
              />
            </GlassPane>
          );
        }
        const value = Number(values[option.id] ?? option.default);
        const step = (direction: number) =>
          set(option.id, snapOptionNumber(value + direction * option.step, option.min, option.max, option.step));
        return (
          <GlassPane key={option.id} className="mf-optl">
            <span>{option.label}</span>
            <span className="mf-stepper">
              <GlassOrb
                size="sm"
                aria-label={`Lower ${option.label.toLowerCase()}`}
                disabled={value <= option.min}
                onClick={() => step(-1)}
              >
                <Icon name="caretLeft" />
              </GlassOrb>
              <output aria-live="polite">{value}</output>
              <GlassOrb
                size="sm"
                aria-label={`Higher ${option.label.toLowerCase()}`}
                disabled={value >= option.max}
                onClick={() => step(1)}
              >
                <Icon name="caretRight" />
              </GlassOrb>
            </span>
          </GlassPane>
        );
      })}
      <GlassPlayButton ref={playRef} wide className="mf-play" onClick={onPlay} />
    </div>
  );
}
