import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { ScopeChoices } from '@ogm/contracts';
import { GENRE_SUGGESTED_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassPickCapacity } from '../../components/glass';
import { FontsStep } from './FontsStep';
import { LogoStep } from './LogoStep';
import { adjustStyleChoices, lookThumbnail, pickedLook, styleChoices, useCatalog } from './catalog';
import { NewGameActions, NewGameFrame } from './NewGameFrame';
import { newGameLogoLook, useNewGameImages } from './new-game-images';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { StyleStep } from './StyleStep';
import { GenreFooter } from './GenreFooter';
import {
  STEP_ORDER,
  STATIC_STEPS,
  customScopeAnswerLimit,
  suggestedGameTitle,
  type ChoiceKey,
  type NewGameChoices,
  type StepChoice,
  type StepDefinition,
  type StepKey,
} from './options';
import { useNewGameAssetChoices } from './useNewGameAssetChoices';
import { useNewGameFinish } from './useNewGameFinish';
import { TalkStep, talkScopeChoices } from './TalkStep';
import { WizardScopeSession } from '../../features/scope-chat';
import { useKept } from '../../features/scope-chat/wizard-memory';
import { NewGameAssetStep } from './NewGameAssetStep';
import './new-wizard-header.css';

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

export function NewGameScreen({
  visible = true,
  canAnswerCommands = false,
}: {
  visible?: boolean;
  canAnswerCommands?: boolean;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [choices, setChoices] = useKept<NewGameChoices>('choices', {});
  const [camera, setCamera] = useKept<string | undefined>('camera', undefined);
  const [lookPickerFamilyId, setLookPickerFamilyId] = useKept<string | undefined>('lookPickerFamilyId', undefined);
  const [fonts, setFonts] = useKept<NonNullable<ScopeChoices['fonts']>>('fonts', {});
  const assets = useNewGameAssetChoices();
  const [assetPath, setAssetPath] = useState<readonly string[]>();
  const [soundPath, setSoundPath] = useState<readonly string[]>(['audio']);
  const [previewId, setPreviewId] = useState<string>();
  const [limitFeedback, setLimitFeedback] = useState(0);
  const catalog = useCatalog();
  const families = useMemo(() => styleChoices(catalog.data ?? []), [catalog.data]);
  const adjustStyles = useMemo(() => adjustStyleChoices(catalog.data ?? []), [catalog.data]);
  const step = validStep(search.get('step'));
  const stepIndex = STEP_ORDER.indexOf(step);
  const soundStep = step === 'sound';
  const assetStep = step === 'adjust' || soundStep;
  const picks = soundStep ? assets.soundPicks : assets.assetPicks;
  const selectedFamily = families.find(({ id }) => id === choices.family?.picks[0]);
  const lookLabel = pickedLook(catalog.data ?? [], choices.family?.picks[0], lookPickerFamilyId)?.label;
  const titleSuggestion = suggestedGameTitle(choices);
  const logoLook = newGameLogoLook(choices, assets.visualWants);
  const logo = useNewGameImages(step === 'logo' && visible, titleSuggestion, logoLook);
  const { finishing, finish } = useNewGameFinish(choices, assets, adjustStyles, logo);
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

  useEffect(() => {
    if (!limitFeedback) return;
    const timeout = window.setTimeout(() => setLimitFeedback(0), 300);
    return () => window.clearTimeout(timeout);
  }, [limitFeedback]);

  const go = (next: StepKey) => {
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
    if (finishing) return;
    if (assetStep && previewId) {
      setPreviewId(undefined);
      return;
    }
    if (stepIndex === 0) navigate('/all');
    else go(STEP_ORDER[stepIndex - 1]!);
  };

  const activeScopeChoices =
    step === 'talk' ? talkScopeChoices(choices, camera, fonts, logo.confirmed?.title, assets.preferences) : undefined;

  if (step === 'logo') {
    return (
      <WizardScopeSession>
        <LogoStep
          model={logo}
          step={stepIndex + 1}
          total={STEP_ORDER.length}
          onBack={back}
          onContinue={() => go('talk')}
        />
      </WizardScopeSession>
    );
  }

  const current =
    step === 'talk' || step === 'fonts' || step === 'sound' || step === 'adjust' ? undefined : stepDefinition(step);
  const selected = current ? (choices[current.key] ?? { picks: [] }) : undefined;
  const count = selected ? selected.picks.length + (selected.other ? 1 : 0) : 0;
  const genre = step === 'genre';
  const genreFull = genre && count >= STATIC_STEPS.genre.max;
  const otherMaxLength = current ? customScopeAnswerLimit(choices, current.key) : undefined;
  const next = () => go(STEP_ORDER[stepIndex + 1] ?? 'talk');
  const skip = () => {
    if (current?.key === 'family' && assets.reviewsLocked) {
      next();
      return;
    }
    if (current) {
      setChoice(current.key, { picks: [] });
      if (current.key === 'family') {
        setCamera(undefined);
        setLookPickerFamilyId(undefined);
        setAssetPath(undefined);
        if (choices.family?.picks.length) assets.clearVisual();
      }
    }
    if (step === 'fonts') setFonts({});
    next();
  };
  const showSkip = current !== undefined || step === 'fonts';
  if (step === 'fonts') {
    return (
      <WizardScopeSession>
        <FontsStep
          {...{ step: stepIndex + 1, total: STEP_ORDER.length, onBack: back, onSkip: skip, onNext: next }}
          background={lookThumbnail([selectedFamily, ...families])}
          value={fonts}
          onChange={setFonts}
        />
      </WizardScopeSession>
    );
  }
  const title =
    {
      talk: 'Talk it through',
      sound: 'Music and sound',
      adjust: 'Assets',
    }[step as 'talk' | 'sound' | 'adjust'] ??
    current?.title ??
    '';

  const frame = (
    <NewGameFrame
      step={step}
      index={stepIndex}
      title={title}
      back={back}
      finishing={finishing}
      assetAdvance={
        step === 'adjust'
          ? {
              label: picks.length || Object.keys(assets.assetRatings).length ? 'Next' : 'Skip',
              onClick: next,
              disabled: !!previewId,
            }
          : undefined
      }
      footer={
        genre ? (
          <GenreFooter count={count} onSkip={skip} onNext={next} />
        ) : soundStep ? (
          !previewId && (
            <footer className="new-game-foot">
              <NewGameActions
                onSkip={next}
                onNext={next}
                skipClassName="new-sound-skip"
                nextClassName="new-sound-next"
              />
            </footer>
          )
        ) : step !== 'talk' && !assetStep ? (
          <footer className="new-game-foot">
            <NewGameActions onSkip={showSkip ? skip : undefined} onNext={next} />
          </footer>
        ) : undefined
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
            scopeChoices={activeScopeChoices}
            lookLabel={lookLabel}
            canAnswerCommands={canAnswerCommands}
            onFinish={finish}
            onSession={(sessionId) => {
              testState.sessionId = sessionId;
            }}
          />
        ) : assetStep ? (
          <NewGameAssetStep
            sound={soundStep}
            assets={assets}
            selectedLook={selectedFamily}
            path={soundStep ? soundPath : assetPath}
            onPathChange={soundStep ? setSoundPath : setAssetPath}
            previewId={previewId}
            onPreview={setPreviewId}
          />
        ) : (
          <>
            {step === 'family' && assets.reviewsLocked ? (
              <p role="status">{lookLabel ?? 'Any look'}. Your asset reviews are locked while setup finishes.</p>
            ) : step === 'family' && catalog.isError ? (
              <p className="new-retry" role="alert">
                Style choices are unavailable. <GlassButton onClick={() => void catalog.refetch()}>Retry</GlassButton>
              </p>
            ) : step === 'family' && catalog.isPending ? (
              <p role="status">Loading looks…</p>
            ) : step === 'family' ? (
              <StyleStep
                families={catalog.data ?? []}
                catalogRevision={catalog.dataUpdatedAt}
                selected={selected?.picks ?? []}
                selectedPickerFamilyId={lookPickerFamilyId}
                other={selected?.other}
                otherMaxLength={otherMaxLength}
                suggestedTags={suggestedTags}
                suggestedBy={suggestedBy}
                onOtherChange={(other) => {
                  setCamera(undefined);
                  setLookPickerFamilyId(undefined);
                  setAssetPath(undefined);
                  if (choices.family?.picks.length) assets.clearVisual();
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: [], ...(other ? { other } : {}) },
                  }));
                }}
                onSelect={(id, camera, pickerFamilyId) => {
                  setCamera(camera);
                  setLookPickerFamilyId(pickerFamilyId);
                  if (id !== choices.family?.picks[0]) {
                    setAssetPath(undefined);
                    assets.clearVisual();
                  }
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
                {current?.options.map((item) => {
                  const pressed = selected?.picks.includes(item.id) ?? false;
                  return (
                    <OptionTile
                      key={item.id}
                      {...item}
                      pressed={pressed}
                      atLimit={!genre && !pressed && count >= current.max && current.max > 1}
                      tall={step === 'players'}
                      disabled={item.disabled || (genreFull && !pressed)}
                      limitFeedback={limitFeedback}
                      onToggle={() => toggle(current.key, item.id, current.max)}
                    />
                  );
                })}
                {current ? (
                  <OtherTile
                    key={current.key}
                    title={current.title}
                    value={selected?.other}
                    maxLength={otherMaxLength}
                    full={current.max > 1 && count >= current.max}
                    atLimit={step !== 'genre' && current.max > 1 && count >= current.max}
                    tall={step === 'players'}
                    disabled={genreFull && !selected?.other}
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
            {current && !genre && current.max > 1 && <GlassPickCapacity count={count} capacity={current.max} />}
          </>
        )}
      </div>
    </NewGameFrame>
  );
  return <WizardScopeSession choices={activeScopeChoices}>{frame}</WizardScopeSession>;
}

function validStep(value: string | null): StepKey {
  if (value === 'summary') return 'adjust';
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
