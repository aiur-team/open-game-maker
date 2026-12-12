import { api } from '../../lib/api/client';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { GENRE_SUGGESTED_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { registerTestApi } from '../../app/testHook';
import {
  CatalogueIcon,
  GlassButton,
  GlassDrillTally,
  GlassOrb,
  GlassPickCapacity,
  GlassTag,
  GlassWantButtons,
} from '../../components/glass';
import { ScopeChat } from '../../features/scope-chat';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { AdjustStep, initialAdjustView } from './AdjustStep';
import { AdjustSummary } from './AdjustSummary';
import { emptyAdjustSelection, countAdjustChoices, toggleAdjustChoice } from './adjust-selection';
import { loadAdjustInventory } from './adjust-inventory';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { FontsStep } from './FontsStep';
import { adjustStyleChoices, styleChoices, useCatalog } from './catalog';
import { SoundStep } from './SoundStep';
import { NewGameFrame } from './NewGameFrame';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { StyleStep } from './StyleStep';
import {
  STEP_ORDER,
  STATIC_STEPS,
  choiceLabels,
  customScopeAnswerLimit,
  scopeChoicesFrom,
  type ChoiceKey,
  type NewGameChoices,
  type StepChoice,
  type StepDefinition,
  type StepKey,
} from './options';
import { useCreateGame } from './useCreateGame';
import { admissionRefusal, admitNewGame, type AdmissionResult } from '../../features/scope-chat/admit';
import './new.css';
import './new-prototype.css';

const STEP_COLORS: Record<ChoiceKey, string> = {
  genre: 'var(--orange-b)',
  vibe: 'var(--purple-b)',
  family: 'var(--blue-b)',
  sound: 'var(--red-b)',
  world: 'var(--green-b)',
  players: 'var(--aqua-b)',
};

const testState: { step: StepKey; picks: NewGameChoices; sessionId?: string } = {
  step: 'genre',
  picks: {},
};
let testApiRegistered = false;

export function NewGameScreen({ canAnswerCommands = false }: { canAnswerCommands?: boolean }) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [choices, setChoices] = useState<NewGameChoices>({});
  const [camera, setCamera] = useState<string>();
  const [lookPickerFamilyId, setLookPickerFamilyId] = useState<string>();
  const [fonts, setFonts] = useState<NonNullable<ScopeChoices['fonts']>>({});
  const [adjust, setAdjust] = useState(emptyAdjustSelection);
  /* Sounds liked or disliked on the Sound step: its button reads Next only for those, not for Adjust's picks. */
  const [soundIds, setSoundIds] = useState<readonly string[]>([]);
  const [adjustLocation, setAdjustLocation] = useState<{ setId?: string; packId?: string }>({});
  const [adjustView, setAdjustView] = useState(initialAdjustView);
  const [previewId, setPreviewId] = useState<string>();
  const [summaryReady, setSummaryReady] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const finishInFlight = useRef<Promise<AdmissionResult> | null>(null);
  const adjustSaveState = useRef(emptyAdjustSaveState());
  const [limitFeedback, setLimitFeedback] = useState(0);
  const ensureGame = useCreateGame();
  const catalog = useCatalog();
  const families = useMemo(() => styleChoices(catalog.data ?? []), [catalog.data]);
  const adjustStyles = useMemo(() => adjustStyleChoices(catalog.data ?? []), [catalog.data]);
  const step = validStep(search.get('step'));
  const stepIndex = STEP_ORDER.indexOf(step);
  const selectedFamily = families.find(({ id }) => id === choices.family?.picks[0]);
  const alternateLook =
    lookPickerFamilyId && lookPickerFamilyId !== selectedFamily?.familyId
      ? catalog.data?.find(({ id }) => id === lookPickerFamilyId)?.label
      : undefined;
  const lookLabel = alternateLook ?? selectedFamily?.familyLabel ?? selectedFamily?.label;
  const genrePicks = choices.genre?.picks;
  const suggestedTags = useMemo(() => suggestedTagsFor(genrePicks ?? []), [genrePicks]);
  const suggestedBy = STATIC_STEPS.genre.options.find(
    ({ id }) => genrePicks?.includes(id) && GENRE_SUGGESTED_TAGS[id] !== undefined,
  );

  testState.step = step;
  testState.picks = choices;
  useEffect(() => {
    if (testApiRegistered || !window.__ogmHost) return;
    registerTestApi('new', {
      get step() {
        return testState.step;
      },
      get picks() {
        return testState.picks;
      },
      get sessionId() {
        return testState.sessionId;
      },
    });
    testApiRegistered = true;
  }, []);

  const finishOnce = async ({
    sessionId,
    scope,
    attempt,
    start,
    retainDraft,
  }: {
    sessionId: string;
    scope: AgreedScope;
    attempt: number;
    start: 'now' | 'at_reset';
    retainDraft(): void;
  }) => {
    retainDraft();
    let gameId: string;
    try {
      gameId = await ensureGame(choices);
      const inventory = await loadAdjustInventory(adjust, adjustStyles, true);
      await saveAdjustSelection(gameId, adjust, inventory, api, adjustSaveState.current, adjustStyles);
    } catch (error) {
      const refusal = admissionRefusal(error);
      if (refusal) return refusal;
      throw error;
    }
    await api(`/game-drafts/${encodeURIComponent(sessionId)}/attach-game`, {
      method: 'POST',
      reauthenticate: true,
      json: { gameId },
    });
    await api(`/game-drafts/${encodeURIComponent(sessionId)}/complete`, { method: 'POST', reauthenticate: true });
    const result = await admitNewGame(
      { gameId, sessionId, scope, attempt, start },
      { request: api, navigate: () => undefined },
    );
    if (result.kind === 'accepted') {
      navigate(`/games?spotlight=${encodeURIComponent(gameId)}`);
    }
    return result;
  };

  const finish: typeof finishOnce = (input) => {
    if (finishInFlight.current) return finishInFlight.current;
    setFinishing(true);
    const pending = finishOnce(input).finally(() => {
      finishInFlight.current = null;
      setFinishing(false);
    });
    finishInFlight.current = pending;
    return pending;
  };

  useEffect(() => {
    if (!limitFeedback) return;
    const timeout = window.setTimeout(() => setLimitFeedback(0), 300);
    return () => window.clearTimeout(timeout);
  }, [limitFeedback]);

  const go = (next: StepKey) => {
    if (next === 'summary') setSummaryReady(false);
    const params = new URLSearchParams(search);
    params.set('step', next);
    setSearch(params);
    setLimitFeedback(0);
  };

  const setChoice = (key: ChoiceKey, next: StepChoice) => {
    setLimitFeedback(0);
    setChoices((current) => ({ ...current, [key]: next }));
  };

  const rejectLimit = () => {
    setLimitFeedback((current) => current + 1);
    window.navigator.vibrate?.(10);
  };

  const toggle = (key: ChoiceKey, id: string, max: number) => {
    const current = choices[key] ?? { picks: [] };
    if (current.picks.includes(id)) {
      setChoice(key, { ...current, picks: current.picks.filter((pick) => pick !== id) });
      return;
    }
    if (max === 1) {
      setChoice(key, { picks: [id] });
      return;
    }
    if (current.picks.length + (current.other ? 1 : 0) >= max) {
      rejectLimit();
      return;
    }
    setChoice(key, { ...current, picks: [...current.picks, id] });
  };

  const back = () => {
    if (finishInFlight.current) return;
    if (step === 'adjust' && previewId) {
      setPreviewId(undefined);
      return;
    }
    if (step === 'adjust' && adjustLocation.packId) {
      setAdjustLocation({ setId: adjustLocation.setId });
      return;
    }
    if (step === 'adjust' && adjustLocation.setId) {
      setAdjustLocation({});
      return;
    }
    if (stepIndex === 0) navigate('/all');
    else go(STEP_ORDER[stepIndex - 1]!);
  };

  const current =
    step === 'talk' || step === 'fonts' || step === 'sound' || step === 'adjust' || step === 'summary'
      ? undefined
      : stepDefinition(step);
  const selected = current ? (choices[current.key] ?? { picks: [] }) : undefined;
  const count = selected ? selected.picks.length + (selected.other ? 1 : 0) : 0;
  const otherMaxLength = current ? customScopeAnswerLimit(choices, current.key) : undefined;

  const openedSet =
    step === 'adjust' && !adjustLocation.packId
      ? adjustStyles.find(({ id }) => id === adjustLocation.setId)
      : undefined;
  const adjustCount = countAdjustChoices(adjust);
  const next = () => go(STEP_ORDER[stepIndex + 1] ?? 'talk');
  const editAdjust = () => {
    setAdjustLocation({});
    go('adjust');
  };
  const skip = () => {
    if (current) {
      setChoice(current.key, { picks: [] });
      if (current.key === 'family') {
        setCamera(undefined);
        setLookPickerFamilyId(undefined);
      }
    }
    if (step === 'fonts') setFonts({});
    next();
  };
  const showSkip = current !== undefined || step === 'fonts';
  const title =
    {
      talk: 'Talk it through',
      fonts: 'Fonts',
      sound: 'Sound',
      summary: 'Start with',
      adjust: 'Adjust',
    }[step as 'talk' | 'fonts' | 'sound' | 'summary' | 'adjust'] ??
    current?.title ??
    '';
  const answerValue = (key: 'genre' | 'vibe' | 'family' | 'world' | 'players') => {
    const choice = choices[key];
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
    return [...labels, ...(choice?.other ? [choice.other] : [])].join(', ');
  };

  return (
    <NewGameFrame
      step={step}
      index={stepIndex}
      title={title}
      drillTitle={openedSet?.label}
      back={back}
      finishing={finishing}
      headerAction={
        openedSet && (
          <GlassWantButtons
            label={openedSet.label}
            value={adjust.set[openedSet.id]}
            onChange={(value) => setAdjust((selection) => toggleAdjustChoice(selection, 'set', openedSet.id, value))}
          />
        )
      }
      footer={
        step !== 'talk' &&
        !previewId && (
          <>
            {step === 'adjust' && <GlassDrillTally wanted={adjustCount.want} unwanted={adjustCount.avoid} />}
            {step === 'summary' && (
              <GlassOrb className="new-adjust-action" size="lg" aria-label="Adjust" onClick={editAdjust}>
                <CatalogueIcon name="adjust" size={24} />
              </GlassOrb>
            )}
            {showSkip && (
              <GlassButton className="new-skip" size="lg" onClick={skip}>
                Skip
              </GlassButton>
            )}
            <GlassButton
              className="new-next"
              tone={step === 'sound' ? 'go' : 'info'}
              size="lg"
              aria-label={step === 'sound' ? undefined : 'Next'}
              disabled={step === 'summary' && !summaryReady}
              onClick={next}
            >
              {step === 'sound' ? (
                soundIds.some((id) => adjust.asset[id]) ? (
                  'Next'
                ) : (
                  'Skip'
                )
              ) : (
                <CatalogueIcon name="forward" size={24} />
              )}
            </GlassButton>
          </>
        )
      }
    >
      <div
        key={step}
        className="new-game-body"
        data-step={step}
        style={{ '--new-color': STEP_COLORS[step as ChoiceKey] } as CSSProperties & { '--new-color'?: string }}
      >
        {step === 'talk' ? (
          <TalkStep
            choices={choices}
            fonts={fonts}
            lookLabel={lookLabel}
            camera={camera}
            canAnswerCommands={canAnswerCommands}
            onFinish={finish}
            onSession={(sessionId) => {
              testState.sessionId = sessionId;
            }}
          />
        ) : step === 'adjust' ? (
          previewId ? (
            <CatalogueDetailScreen
              assetIdOverride={previewId}
              onBack={() => setPreviewId(undefined)}
              onSelectAsset={setPreviewId}
            />
          ) : catalog.isPending ? (
            <p>Loading assets…</p>
          ) : catalog.isError ? (
            <p className="new-retry" role="alert">
              Asset choices are unavailable. <GlassButton onClick={() => void catalog.refetch()}>Retry</GlassButton>
            </p>
          ) : (
            <AdjustStep
              styles={adjustStyles}
              selectedStyleId={choices.family?.picks[0]}
              allowAiGenerated={true}
              selection={adjust}
              showTally={false}
              showSetActions={false}
              answers={(['genre', 'vibe', 'family', 'world', 'players'] as const).map((key) => ({
                label: key === 'family' ? 'Look' : STATIC_STEPS[key].title,
                value: answerValue(key) || 'Open-ended',
                onEdit: () => {
                  setAdjustLocation({});
                  go(key);
                },
              }))}
              onChange={setAdjust}
              onPreview={(asset) => setPreviewId(asset.id)}
              location={adjustLocation}
              onLocationChange={setAdjustLocation}
              view={adjustView}
              onViewChange={setAdjustView}
              suggestedTags={suggestedTags}
              worlds={[...choiceLabels('world', choices.world), ...(choices.world?.other ? [choices.world.other] : [])]}
              vibes={[...choiceLabels('vibe', choices.vibe), ...(choices.vibe?.other ? [choices.vibe.other] : [])]}
            />
          )
        ) : step === 'summary' ? (
          <AdjustSummary
            styles={adjustStyles}
            selection={adjust}
            allowAiGenerated={true}
            onEdit={editAdjust}
            onReady={setSummaryReady}
          />
        ) : step === 'sound' ? (
          <SoundStep
            selection={adjust}
            onChange={(next) => {
              const changed = [...new Set([...Object.keys(next.asset), ...Object.keys(adjust.asset)])].filter(
                (id) => next.asset[id] !== adjust.asset[id],
              );
              setSoundIds((ids) => [...new Set([...ids, ...changed])]);
              setAdjust(next);
            }}
          />
        ) : step === 'fonts' ? (
          <FontsStep
            title={
              [choiceLabels('vibe', choices.vibe)[0], choiceLabels('genre', choices.genre)[0]]
                .filter(Boolean)
                .join(' ') || 'New game'
            }
            subtitle={
              [...choiceLabels('genre', choices.genre), ...choiceLabels('world', choices.world)].join(', ') ||
              'Your game'
            }
            background={selectedFamily?.packs.find((pack) => pack.thumbnailUrl)?.thumbnailUrl}
            allowAiGenerated={true}
            value={fonts}
            onChange={setFonts}
          />
        ) : (
          <>
            {step === 'family' && catalog.isError ? (
              <p className="new-retry" role="alert">
                Style choices are unavailable. <GlassButton onClick={() => void catalog.refetch()}>Retry</GlassButton>
              </p>
            ) : step === 'family' && catalog.isPending ? (
              <p role="status">Loading looks…</p>
            ) : step === 'family' ? (
              <StyleStep
                families={catalog.data ?? []}
                selected={selected?.picks ?? []}
                selectedPickerFamilyId={lookPickerFamilyId}
                other={selected?.other}
                otherMaxLength={otherMaxLength}
                suggestedTags={suggestedTags}
                suggestedBy={suggestedBy}
                onOtherChange={(other) => {
                  setCamera(undefined);
                  setLookPickerFamilyId(undefined);
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: [], ...(other ? { other } : {}) },
                  }));
                }}
                onSelect={(id, camera, pickerFamilyId) => {
                  setCamera(camera);
                  setLookPickerFamilyId(pickerFamilyId);
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: [id] },
                  }));
                }}
              />
            ) : (
              <div
                className="new-option-grid"
                role="group"
                aria-label={current?.ask}
                data-layout={step === 'players' ? 'players' : 'choices'}
              >
                {current?.options.map((item) => (
                  <OptionTile
                    key={item.id}
                    {...item}
                    pressed={selected?.picks.includes(item.id) ?? false}
                    atLimit={
                      step !== 'genre' &&
                      count >= (current?.max ?? 1) &&
                      !selected?.picks.includes(item.id) &&
                      current?.max !== 1
                    }
                    tall={step === 'players'}
                    limitFeedback={limitFeedback}
                    onToggle={() => toggle(current.key, item.id, current.max)}
                  />
                ))}
                {current ? (
                  <OtherTile
                    key={current.key}
                    title={current.title}
                    value={selected?.other}
                    maxLength={otherMaxLength}
                    full={current.max > 1 && count >= current.max}
                    atLimit={step !== 'genre' && current.max > 1 && count >= current.max}
                    tall={step === 'players'}
                    limitFeedback={limitFeedback}
                    onFull={rejectLimit}
                    onChange={(other) =>
                      setChoice(current.key, {
                        picks: current.max === 1 && other ? [] : (selected?.picks ?? []),
                        ...(other ? { other } : {}),
                      })
                    }
                  />
                ) : null}
              </div>
            )}
            {current && current.max > 1 ? (
              <>
                {step === 'genre' && <p className="new-hint">{current.hint}</p>}
                <PickCapacity count={count} max={current.max} visible={step !== 'genre'} />
              </>
            ) : null}
          </>
        )}
      </div>
    </NewGameFrame>
  );
}

function PickCapacity({ count, max, visible }: { count: number; max: number; visible: boolean }) {
  if (visible) return <GlassPickCapacity count={count} capacity={max} />;
  return (
    <div className="new-pick-capacity" role="img" aria-label={`${count} of ${max} picked`}>
      {Array.from({ length: max }, (_, index) => (
        <i className={index < count ? 'filled' : ''} aria-hidden="true" key={index} />
      ))}
    </div>
  );
}

function validStep(value: string | null): StepKey {
  return STEP_ORDER.includes(value as StepKey) ? (value as StepKey) : 'genre';
}

function stepDefinition(step: keyof typeof STATIC_STEPS | 'family'): StepDefinition {
  if (step === 'family') {
    return {
      key: 'family',
      title: 'Look',
      ask: 'What should it look like?',
      max: 1,
      options: [],
    };
  }
  return STATIC_STEPS[step];
}

function TalkStep({
  choices,
  fonts,
  lookLabel,
  camera,
  canAnswerCommands,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  lookLabel?: string;
  camera?: string;
  canAnswerCommands: boolean;
  onFinish(input: {
    gameId: string;
    sessionId: string;
    scope: AgreedScope;
    attempt: number;
    start: 'now' | 'at_reset';
    retainDraft(): void;
  }): Promise<AdmissionResult>;
  onSession(sessionId: string): void;
}) {
  const rows = (Object.keys(choices) as ChoiceKey[]).flatMap((key) => {
    const choice = choices[key];
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
    if (choice?.other) labels.push(`“${choice.other}”`);
    return labels.length > 0 ? [{ key, labels }] : [];
  });
  return (
    <>
      {rows.length > 0 ? (
        <div className="talk-picks" role="group" aria-label="Your picks">
          {rows.flatMap((row) => row.labels.map((label) => <GlassTag key={`${row.key}-${label}`}>{label}</GlassTag>))}
        </div>
      ) : null}
      <ScopeChat
        gameId="new-draft"
        choices={scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined)}
        canAnswerCommands={canAnswerCommands}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
