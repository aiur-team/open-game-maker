import { api } from '../../lib/api/client';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { GENRE_SUGGESTED_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { registerTestApi } from '../../app/testHook';
import { AssetBrowser, type SoundRatings } from '../../components/asset-browser/AssetBrowser';
import {
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassOrb,
  GlassStepDots,
  type AssetBrowserItem,
} from '../../components/glass';
import { newGameAssetDraftKey, stageChatAssets } from '../../features/build-chat/asset-draft';
import { ScopeChat } from '../../features/scope-chat';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { AdjustSummary } from './AdjustSummary';
import { emptyAdjustSelection } from './adjust-selection';
import { loadAdjustInventory } from './adjust-inventory';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { FontsStep } from './FontsStep';
import { adjustStyleChoices, styleChoices, useCatalog, type CatalogPack } from './catalog';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { saveSoundDislikes } from './sound-review';
import { StyleStep } from './StyleStep';
import {
  STEP_ORDER,
  STATIC_STEPS,
  WORLD_OPTIONS,
  choiceLabels,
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
import './sound.css';

const STEP_COLORS: Record<ChoiceKey, string> = {
  genre: 'var(--orange-b)',
  vibe: 'var(--purple-b)',
  family: 'var(--blue-b)',
  sound: 'var(--red-b)',
  world: 'var(--green-b)',
  players: 'var(--aqua-b)',
};

const PROTOTYPE_STEPS: StepKey[] = [
  'genre',
  'vibe',
  'family',
  'world',
  'players',
  'adjust',
  'summary',
  'fonts',
  'sound',
  'talk',
];
const SOUND_KINDS = ['music', 'sfx', 'voice'];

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
  const [assetPicks, setAssetPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundPicks, setSoundPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundRatings, setSoundRatings] = useState<SoundRatings>({});
  const sentSoundRatings = useRef<SoundRatings>({});
  const soundReviewSnapshot = useRef<SoundRatings | null>(null);
  const settledSoundDislikes = useRef(new Set<string>());
  const [soundReviewsLocked, setSoundReviewsLocked] = useState(false);
  const [assetPath, setAssetPath] = useState<readonly string[]>();
  const [soundPath, setSoundPath] = useState<readonly string[]>(['audio']);
  const [soundQuery, setSoundQuery] = useState('');
  const browser = useRef<HTMLDivElement>(null);
  const adjust = useMemo(() => {
    const result = emptyAdjustSelection();
    for (const { id } of assetPicks) result.asset[id] = 'want';
    for (const [id, rating] of Object.entries(soundRatings)) {
      if (rating.kind === 'want') result.asset[id] = 'want';
      if (rating.kind === 'avoid') delete result.asset[id];
    }
    return result;
  }, [assetPicks, soundRatings]);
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
  const stepIndex = PROTOTYPE_STEPS.indexOf(step);
  const soundStep = step === 'sound';
  const pendingSoundReviews = soundStep ? Object.values(soundRatings).filter(({ pending }) => pending) : [];
  const assetStep = step === 'adjust' || soundStep;
  const picks = soundStep ? soundPicks : assetPicks;
  const setPicks = soundStep ? setSoundPicks : setAssetPicks;
  const selectedFamily = families.find(({ id }) => id === choices.family?.picks[0]);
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
    try {
      gameId = await ensureGame(choices);
      const inventory = await loadAdjustInventory(adjust, adjustStyles, true);
      await saveAdjustSelection(gameId, adjust, inventory, api, adjustSaveState.current, adjustStyles);
      if (Object.values(soundRatings).some(({ kind }) => kind === 'avoid')) {
        // Retry unresolved dislikes with the same review snapshot.
        if (!soundReviewSnapshot.current) {
          soundReviewSnapshot.current = soundRatings;
          setSoundReviewsLocked(true);
        }
        await saveSoundDislikes(gameId, soundReviewSnapshot.current, settledSoundDislikes.current);
      }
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
    if (assetStep && previewId) {
      setPreviewId(undefined);
      return;
    }
    if (stepIndex === 0) navigate('/all');
    else go(PROTOTYPE_STEPS[stepIndex - 1]!);
  };

  const current =
    step === 'talk' || step === 'fonts' || step === 'sound' || step === 'adjust' || step === 'summary'
      ? undefined
      : stepDefinition(step, families, availableSettings, worldImage);
  const selected = current ? (choices[current.key] ?? { picks: [] }) : undefined;
  const count = selected ? selected.picks.length + (selected.other ? 1 : 0) : 0;
  const next = () => go(PROTOTYPE_STEPS[stepIndex + 1] ?? 'talk');
  const dots = (
    <GlassStepDots appearance={soundStep ? 'sound' : 'new-game'} step={stepIndex + 1} total={PROTOTYPE_STEPS.length} />
  );

  return (
    <section
      className={`new-game-screen${assetStep ? ' new-game-asset-step' : ''}${soundStep ? ' new-game-sound-step' : ''}`}
    >
      {assetStep ? (
        <header className="new-asset-head">
          <GlassOrb aria-label="Back" onClick={back}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
          <div>
            <h1>{soundStep ? 'Sound' : 'Assets'}</h1>
            {dots}
          </div>
          {!soundStep && (
            <GlassOrb aria-label={picks.length ? 'Next' : 'Skip'} tone="info" onClick={next} disabled={!!previewId}>
              <CatalogueIcon name="chevronRight" size={20} />
            </GlassOrb>
          )}
        </header>
      ) : (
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
                : step === 'summary'
                  ? 'Start with'
                  : current?.title}
          </h1>
          {dots}
        </header>
      )}

      {soundStep && !previewId && (
        <div className="new-sound-search">
          <CatalogueSearch value={soundQuery} onChange={setSoundQuery} searchLabel="Search music and sound effects" />
        </div>
      )}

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
            onFinish={finish}
            onSession={(sessionId) => {
              testState.sessionId = sessionId;
            }}
          />
        ) : assetStep ? (
          <>
            <div className="new-asset-browser" ref={browser} hidden={!!previewId}>
              <AssetBrowser
                key={step}
                surface="newgame"
                use="in-game"
                audioLayout={soundStep}
                query={soundStep ? soundQuery : undefined}
                soundRatings={soundStep ? soundRatings : undefined}
                soundReviewsLocked={soundStep && soundReviewsLocked}
                onSoundRate={
                  soundStep
                    ? (items, kind, note) => {
                        if (soundReviewSnapshot.current) return;
                        const at = new Date().toISOString();
                        const sent = sentSoundRatings.current;
                        setSoundRatings((current) => {
                          const next = { ...current };
                          for (const { id, name, image } of items) {
                            const text = note ?? current[id]?.note;
                            const choice = kind === undefined ? current[id]?.kind : (kind ?? undefined);
                            // A cleared sent review remains pending so Skip can restore the last sent value.
                            if (choice || text || sent[id])
                              next[id] = { id, name, image, kind: choice, note: text || undefined, at, pending: true };
                            else delete next[id];
                          }
                          return next;
                        });
                      }
                    : undefined
                }
                reviewQueue={
                  pendingSoundReviews.length
                    ? {
                        count: pendingSoundReviews.length,
                        up: pendingSoundReviews.filter(({ kind }) => kind === 'want').length,
                        down: pendingSoundReviews.filter(({ kind }) => kind === 'avoid').length,
                        notes: pendingSoundReviews.filter(({ note }) => note).length,
                        onSend: () => {
                          stageChatAssets(
                            newGameAssetDraftKey,
                            pendingSoundReviews.map(({ id, name, image, note, kind }) => ({
                              id,
                              name,
                              image,
                              note: note ?? '',
                              review: kind ?? null,
                            })),
                          );
                          const sent = { ...sentSoundRatings.current };
                          const next = { ...soundRatings };
                          for (const rating of pendingSoundReviews) {
                            if (rating.kind || rating.note) {
                              sent[rating.id] = next[rating.id] = { ...rating, pending: false };
                            } else {
                              delete sent[rating.id];
                              delete next[rating.id];
                            }
                          }
                          sentSoundRatings.current = sent;
                          setSoundRatings(next);
                        },
                      }
                    : undefined
                }
                initialPath={soundStep ? soundPath : (assetPath ?? initialVisualPath(selectedFamily?.familyId))}
                onPathChange={soundStep ? setSoundPath : setAssetPath}
                kinds={soundStep ? SOUND_KINDS : undefined}
                initialSelection={picks}
                onSelectionChange={setPicks}
                onOpenAsset={(asset) => {
                  for (const preview of browser.current?.querySelectorAll<HTMLMediaElement>('audio[src], video[src]') ??
                    []) {
                    preview.pause();
                  }
                  setPreviewId(asset.id);
                }}
                onAttach={(items) => stageChatAssets(newGameAssetDraftKey, items)}
              />
            </div>
            {previewId && (
              <CatalogueDetailScreen
                assetIdOverride={previewId}
                onBack={() => setPreviewId(undefined)}
                onSelectAsset={setPreviewId}
              />
            )}
          </>
        ) : step === 'summary' ? (
          <AdjustSummary
            styles={adjustStyles}
            selection={adjust}
            allowAiGenerated={true}
            onEdit={() => go('adjust')}
            onReady={setSummaryReady}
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
                  if (id !== choices.family?.picks[0]) setAssetPath(undefined);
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
      {soundStep && !previewId && (
        <footer className="new-sound-actions">
          <GlassButton
            className="new-sound-skip"
            onClick={() => {
              setSoundPicks([]);
              // Skipping discards pending changes while keeping the exact reviews sent to Talk.
              if (!soundReviewSnapshot.current) setSoundRatings(sentSoundRatings.current);
              next();
            }}
          >
            Skip
          </GlassButton>
          <GlassButton tone="info" glow aria-label="Next" onClick={next}>
            <CatalogueIcon name="arrowRight" size={24} />
          </GlassButton>
        </footer>
      )}
      {step !== 'talk' && !assetStep ? (
        <footer className="new-game-foot">
          <GlassButton
            className="new-next"
            tone="go"
            size="lg"
            disabled={step === 'summary' && !summaryReady}
            onClick={next}
          >
            {count ||
            (step === 'summary' && assetPicks.length > 0) ||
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

function initialVisualPath(familyId?: string): string[] {
  if (!familyId || familyId === 'pixel-art' || familyId === 'isometric-2d') return ['visual', 'pixel'];
  if (familyId.endsWith('-low-poly')) return ['visual', 'lowpoly'];
  if (familyId === 'photoreal') return ['visual', 'hd'];
  if (familyId === 'flat-cartoon' || familyId === 'sketch') return ['visual', 'flat2d'];
  return ['visual'];
}

function validStep(value: string | null): StepKey {
  return STEP_ORDER.includes(value as StepKey) ? (value as StepKey) : 'genre';
}

function stepDefinition(
  step: Exclude<StepKey, 'adjust' | 'summary' | 'fonts' | 'sound' | 'talk'>,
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
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  camera?: string;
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
        choices={scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined)}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
