import { api } from '../../lib/api/client';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { GENRE_SUGGESTED_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassStepDots } from '../../components/glass';
import { ScopeChat } from '../../features/scope-chat';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { AdjustStep, initialAdjustView } from './AdjustStep';
import { AdjustSummary } from './AdjustSummary';
import { emptyAdjustSelection, countAdjustChoices } from './adjust-selection';
import { loadAdjustInventory } from './adjust-inventory';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { FontsStep } from './FontsStep';
import { LogoStep } from './LogoStep';
import { adjustStyleChoices, styleChoices, useCatalog, type CatalogPack } from './catalog';
import { useNewGameLogo } from './new-game-logo';
import { SoundStep } from './SoundStep';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { StyleStep } from './StyleStep';
import {
  STEP_ORDER,
  STATIC_STEPS,
  WORLD_OPTIONS,
  choiceLabels,
  scopeChoicesFrom,
  suggestedGameTitle,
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

export function NewGameScreen() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [choices, setChoices] = useState<NewGameChoices>({});
  const [camera, setCamera] = useState<string>();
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
  const vibe = choiceLabels('vibe', choices.vibe)[0] ?? choices.vibe?.other;
  const logoLook = {
    lookId: choices.family?.picks[0],
    vibe: [choices.family?.other, vibe].filter(Boolean).join(', ').slice(0, 200) || undefined,
  };
  const titleSuggestion = suggestedGameTitle(choices);
  const logo = useNewGameLogo(step === 'logo', titleSuggestion, logoLook);
  const logoScene = selectedFamily?.showcase?.stops[0];
  const lookImage =
    logoScene?.region?.posterUrl ??
    logoScene?.tileFallbackUrl ??
    selectedFamily?.packs.find((pack) => pack.thumbnailUrl)?.thumbnailUrl;
  const availableSettings = selectedFamily?.packs.some((pack) => pack.settings?.length)
    ? selectedFamily.packs.flatMap((pack) => pack.settings ?? [])
    : undefined;
  const allPacks = families.flatMap((family) => family.packs);
  const lookPacks = selectedFamily?.packs ?? [];
  const worldImage = (settings: string[]) => {
    const shows = (pack: CatalogPack) => Boolean(pack.settings?.some((setting) => settings.includes(setting)));
    return thumbnail(lookPacks, shows) ?? thumbnail(allPacks, shows);
  };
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
    const title = scope.title;
    const logoSelection = logo.confirmed?.title === title ? logo.confirmed.selection : logoLook;
    try {
      gameId = await ensureGame(choices, { title, logo: logoSelection });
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
    if (current.picks.length + (current.other ? 1 : 0) >= max) {
      rejectLimit();
      return;
    }
    setChoice(key, { ...current, picks: max === 1 ? [id] : [...current.picks, id] });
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

  if (step === 'logo') {
    return (
      <LogoStep
        model={logo}
        background={lookImage}
        step={stepIndex + 1}
        total={STEP_ORDER.length}
        onBack={back}
        onContinue={() => go('talk')}
      />
    );
  }

  const current =
    step === 'talk' || step === 'fonts' || step === 'sound' || step === 'adjust' || step === 'summary'
      ? undefined
      : stepDefinition(step, families, availableSettings, worldImage);
  const selected = current ? (choices[current.key] ?? { picks: [] }) : undefined;
  const count = selected ? selected.picks.length + (selected.other ? 1 : 0) : 0;

  return (
    <section className="new-game-screen">
      <header className="new-game-head">
        <div className="new-head-back">
          <GlassButton className="new-back" size="sm" onClick={back} disabled={finishing}>
            Back
          </GlassButton>
        </div>
        <h1>
          {step === 'talk'
            ? 'Talk it through'
            : step === 'fonts'
              ? 'Fonts'
              : step === 'sound'
                ? 'Sound'
                : step === 'summary'
                  ? 'Start with'
                  : step === 'adjust'
                    ? 'Adjust'
                    : current?.title}
        </h1>
        <GlassStepDots appearance="new-game" step={stepIndex + 1} total={STEP_ORDER.length} />
      </header>

      <div
        className="new-game-body"
        data-step={step}
        style={{ '--new-color': STEP_COLORS[step as ChoiceKey] } as CSSProperties & { '--new-color'?: string }}
      >
        {step === 'talk' ? (
          <TalkStep
            choices={choices}
            fonts={fonts}
            camera={camera}
            title={logo.confirmed?.title}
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
            onEdit={() => {
              setAdjustLocation({});
              go('adjust');
            }}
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
            title={titleSuggestion}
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
            <p className="new-ask">{current?.ask}</p>
            {current?.hint ? <p className="new-hint">{current.hint}</p> : null}
            {step === 'family' && catalog.isError ? (
              <p className="new-retry" role="alert">
                Style choices are unavailable. <GlassButton onClick={() => void catalog.refetch()}>Retry</GlassButton>
              </p>
            ) : step === 'family' ? (
              <StyleStep
                families={catalog.data ?? []}
                selected={selected?.picks ?? []}
                other={selected?.other}
                full={count >= (current?.max ?? 1)}
                suggestedTags={suggestedTags}
                suggestedBy={suggestedBy}
                onFull={rejectLimit}
                onOtherChange={(other) =>
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: selected?.picks ?? [], ...(other ? { other } : {}) },
                    world: undefined,
                  }))
                }
                onSelect={(id, camera) => {
                  setCamera(camera);
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: [id] },
                    world: undefined,
                  }));
                }}
              />
            ) : (
              <div
                className="new-option-grid"
                role="group"
                aria-label={current?.ask}
                data-layout={step === 'world' ? 'tiles' : undefined}
              >
                {current?.options.map((item) => (
                  <OptionTile
                    key={item.id}
                    {...item}
                    pressed={selected?.picks.includes(item.id) ?? false}
                    limitFeedback={limitFeedback}
                    onToggle={() => toggle(current.key, item.id, current.max)}
                  />
                ))}
                {current && current.key !== 'world' ? (
                  <OtherTile
                    title={current.title}
                    value={selected?.other}
                    full={count >= current.max}
                    limitFeedback={limitFeedback}
                    onFull={rejectLimit}
                    onChange={(other) =>
                      setChoice(current.key, { picks: selected?.picks ?? [], ...(other ? { other } : {}) })
                    }
                  />
                ) : null}
              </div>
            )}
            {current && current.max > 1 && current.key !== 'world' ? (
              <PickCapacity count={count} max={current.max} />
            ) : null}
          </>
        )}
      </div>

      {step !== 'talk' && !previewId ? (
        <footer className="new-game-foot">
          <GlassButton
            className="new-next"
            tone="go"
            size="lg"
            disabled={step === 'summary' && !summaryReady}
            onClick={() => go(STEP_ORDER[stepIndex + 1] ?? 'talk')}
          >
            {count ||
            ((step === 'adjust' || step === 'summary') &&
              (countAdjustChoices(adjust).want || countAdjustChoices(adjust).avoid)) ||
            (step === 'sound' && soundIds.some((id) => adjust.asset[id])) ||
            (step === 'fonts' && (fonts.title || fonts.gameText))
              ? 'Next'
              : 'Skip'}
          </GlassButton>
        </footer>
      ) : null}
    </section>
  );
}

function PickCapacity({ count, max }: { count: number; max: number }) {
  return (
    <div className="new-pick-capacity" role="img" aria-label={`${count} of ${max} picked`}>
      {Array.from({ length: max }, (_, index) => (
        <i className={index < count ? 'filled' : ''} aria-hidden="true" key={index} />
      ))}
    </div>
  );
}

function thumbnail(packs: CatalogPack[], matches: (pack: CatalogPack) => boolean): string | null {
  return packs.find((pack) => pack.thumbnailUrl && matches(pack))?.thumbnailUrl ?? null;
}

function validStep(value: string | null): StepKey {
  return STEP_ORDER.includes(value as StepKey) ? (value as StepKey) : 'genre';
}

function stepDefinition(
  step: Exclude<StepKey, 'adjust' | 'summary' | 'fonts' | 'sound' | 'logo' | 'talk'>,
  families: { id: string; label: string }[],
  availableSettings: string[] | undefined,
  worldImage: (settings: string[]) => string | null,
): StepDefinition {
  if (step === 'family') {
    return {
      key: 'family',
      title: 'Art',
      ask: 'What should it look like?',
      hint: 'Pick one',
      max: 1,
      options: families,
    };
  }
  if (step === 'world') {
    return {
      ...STATIC_STEPS.world,
      hint: undefined,
      max: WORLD_OPTIONS.length,
      options: WORLD_OPTIONS.map(({ settings, ...item }) => ({
        ...item,
        disabled: availableSettings !== undefined && !settings.some((setting) => availableSettings.includes(setting)),
        image: worldImage(settings),
      })),
    };
  }
  return STATIC_STEPS[step];
}

function TalkStep({
  choices,
  fonts,
  camera,
  title,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  camera?: string;
  title?: string;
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
    const labels = choiceLabels(key, choice);
    if (choice?.other) labels.push(`“${choice.other}”`);
    return labels.length > 0 ? [{ key, labels }] : [];
  });
  return (
    <>
      {rows.length > 0 ? (
        <div className="new-summary talk-picks" aria-label="Your picks">
          {rows.flatMap((row) =>
            row.labels.map((label) => (
              <span className="new-chip" key={`${row.key}-${label}`}>
                {label}
              </span>
            )),
          )}
        </div>
      ) : null}
      <ScopeChat
        gameId="new-draft"
        choices={scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined, title)}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
