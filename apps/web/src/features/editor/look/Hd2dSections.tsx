import { useRef, useState, type ComponentProps, type ReactNode } from 'react';

import { GlassBoardButton, GlassSlider, GlassSwitch } from '../../../components/glass';
import {
  anyWeather,
  FOCUS_MODES,
  readable,
  sameDoc,
  setClouds,
  setFocusMode,
  setShafts,
  shaftWeathers,
  slidersFor,
  TABS,
  toggleShaftWeather,
  weathers,
  type Hd2dDoc,
  type Slider,
  type TabId,
} from '../hd2d/controls';
import type { useCompare } from '../settings/compare';
import { goAcross } from '../settings/keys';
import { SettingFrame } from '../settings/SettingFrame';
import { EditorIcon, type EditorControls } from '../shell';
import type { Light } from './light';
import { SplitButton } from './SplitButton';
import { useLight, type LightEdit } from './use-light';
import './look.css';

/**
 * The light of the running scene, a tab for each part of it: sun shafts, clouds, weather, light, focus and particles.
 * The game draws every change, so what the creator sees is what plays.
 */
export function Hd2dSections({
  light,
  list,
  compare,
}: {
  light: Light;
  list: EditorControls;
  compare: ReturnType<typeof useCompare>;
}) {
  const [tab, setTab] = useState<TabId>('light');
  const edit = useLight(light, list, compare.compared);
  const { doc, saved } = edit;
  /* What was switched off comes back as it was. */
  const parked = useRef<Pick<Hd2dDoc['lighting'], 'shafts' | 'clouds'>>({});
  return (
    <>
      <div className="light-tabs">
        <div className="seg" role="group" aria-label="Light" onKeyDown={goAcross}>
          {TABS.map(({ id, label, icon }) => (
            <GlassBoardButton key={id} aria-label={label} aria-pressed={id === tab} onClick={() => setTab(id)}>
              <EditorIcon name={icon} size={20} />
            </GlassBoardButton>
          ))}
        </div>
        <SplitButton compare={compare} />
      </div>
      {tab === 'shafts' ? (
        <SwitchRow
          edit={edit}
          label="Sun shafts"
          isOn={({ lighting }) => lighting.shafts !== undefined}
          set={(on) => {
            if (!on) parked.current.shafts = doc.lighting.shafts;
            return setShafts(doc, on, parked.current.shafts);
          }}
          restored={() => setShafts(doc, saved.lighting.shafts !== undefined, saved.lighting.shafts)}
        />
      ) : null}
      {tab === 'clouds' ? (
        <SwitchRow
          edit={edit}
          label="Cloud shadows"
          isOn={({ lighting }) => lighting.clouds !== undefined}
          set={(on) => {
            if (!on) parked.current.clouds = doc.lighting.clouds;
            return setClouds(doc, on, parked.current.clouds);
          }}
          restored={() => setClouds(doc, saved.lighting.clouds !== undefined, saved.lighting.clouds)}
        />
      ) : null}
      {tab === 'weather' ? <WeatherRows edit={edit} /> : null}
      {tab === 'focus' ? (
        <Chips
          edit={edit}
          label="Focus"
          changed={doc.focus.mode !== saved.focus.mode}
          restored={() => setFocusMode(doc, saved.focus.mode)}
        >
          {FOCUS_MODES.map(({ id, label }) => (
            <Chip
              key={id}
              label={label}
              isOn={doc.focus.mode === id}
              edit={edit}
              onPick={() => edit.pick(setFocusMode(doc, id))}
            />
          ))}
        </Chips>
      ) : null}
      {slidersFor(tab, doc).map((slider) => (
        <SliderRow key={`${tab} ${slider.id}`} edit={edit} tab={tab} slider={slider} />
      ))}
    </>
  );
}

/** The preview is of this moment; which weathers let the shafts through is part of the light. */
function WeatherRows({ edit }: { edit: LightEdit }) {
  const { doc, saved, weather } = edit;
  const offered = weathers(doc, weather);
  const allowed = shaftWeathers(doc);
  const wasAllowed = shaftWeathers(saved);
  const restored = () => {
    const next = structuredClone(doc);
    const { shafts } = next.lighting;
    if (shafts) {
      const { when } = saved.lighting.shafts ?? {};
      if (when) shafts.when = structuredClone(when);
      else delete shafts.when;
    }
    return next;
  };
  return (
    <>
      <Chips edit={edit} label="Preview">
        {offered.map((name) => (
          <Chip
            key={name}
            label={readable(name)}
            isOn={weather === name}
            edit={edit}
            onPick={() => edit.preview(name)}
          />
        ))}
      </Chips>
      {doc.lighting.shafts ? (
        <Chips
          edit={edit}
          label="Shafts in"
          changed={saved.lighting.shafts !== undefined && !sameDoc(allowed ?? null, wasAllowed ?? null)}
          restored={restored}
        >
          <Chip label="Any" isOn={!allowed} edit={edit} onPick={() => edit.pick(anyWeather(doc))} />
          {offered.map((name) => (
            <Chip
              key={name}
              label={readable(name)}
              isOn={allowed?.includes(name) ?? false}
              edit={edit}
              onPick={() => edit.pick(toggleShaftWeather(doc, name, offered))}
            />
          ))}
        </Chips>
      ) : null}
    </>
  );
}

function SliderRow({ edit, tab, slider }: { edit: LightEdit; tab: TabId; slider: Slider }) {
  const { doc, saved, disabled, row } = edit;
  const { id, label, min, max, step, value, shown } = slider;
  /* Without one in the saved light, the switch above is what changed. */
  const before = slidersFor(tab, saved).find((other) => other.id === id);
  const changed = before !== undefined && before.value !== value;
  return (
    <Row edit={edit} label={label} changed={changed} restored={() => slider.set(doc, before!.value)} {...row}>
      {(reset) => (
        <GlassSlider
          aria-label={label}
          {...{ min, max, step, value, disabled, changed, reset }}
          displayValue={shown}
          onChange={({ currentTarget }) => edit.move(slider.set(doc, currentTarget.valueAsNumber))}
        />
      )}
    </Row>
  );
}

function SwitchRow({
  edit,
  label,
  isOn,
  set,
  restored,
}: {
  edit: LightEdit;
  label: string;
  isOn(doc: Hd2dDoc): boolean;
  set(on: boolean): Hd2dDoc;
  restored(): Hd2dDoc;
}) {
  const on = isOn(edit.doc);
  return (
    <Row edit={edit} label={label} changed={on !== isOn(edit.saved)} restored={restored}>
      <GlassSwitch
        aria-label={label}
        checked={on}
        disabled={edit.disabled}
        onCheckedChange={(next) => edit.pick(set(next))}
      />
    </Row>
  );
}

type RowProps = {
  edit: LightEdit;
  label: string;
  changed?: boolean;
  /** The light with this row as it was. */
  restored?(): Hd2dDoc;
  children: ComponentProps<typeof SettingFrame>['children'];
};
function Row({ edit, label, changed, restored, ...props }: RowProps & Partial<LightEdit['row']>) {
  return (
    <SettingFrame
      context={{ control: { label } }}
      changed={changed}
      compared={edit.isCompared && changed ? { value: undefined } : undefined}
      onReset={restored && (() => edit.reset(restored()))}
      resetDisabled={edit.resetDisabled}
      {...props}
    />
  );
}

function Chips({ children, ...row }: RowProps & { children: ReactNode }) {
  return (
    <Row {...row}>
      <div className="light-chips" role="group" aria-label={row.label} onKeyDown={goAcross}>
        {children}
      </div>
    </Row>
  );
}

function Chip({ edit, label, isOn, onPick }: { edit: LightEdit; label: string; isOn: boolean; onPick(): void }) {
  return (
    <GlassBoardButton aria-pressed={isOn} disabled={edit.disabled} onClick={onPick}>
      {label}
    </GlassBoardButton>
  );
}
