import { api } from '../../lib/api/client';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { GENRE_SUGGESTED_TAGS, suggestedTagsFor } from '@ogm/contracts/browser';

import { registerTestApi } from '../../app/testHook';
import { AssetBrowser, type SoundRatings } from '../../components/asset-browser/AssetBrowser';
import { Icon } from '../../components/Icon';
import {
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassOrb,
  GlassSelectionDots,
  GlassStepDots,
  type AssetBrowserItem,
} from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import type { AssetBrowserVote } from '../../components/glass/asset-browser/types';
import { newGameAssetDraftKey, stageChatAssets } from '../../features/build-chat/asset-draft';
import { ScopeChat } from '../../features/scope-chat';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { AdjustSummary } from './AdjustSummary';
import { emptyAdjustSelection } from './adjust-selection';
import { loadAdjustInventory } from './adjust-inventory';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { FontsStep } from './FontsStep';
import { LogoStep } from './LogoStep';
import { adjustStyleChoices, styleChoices, useCatalog, type CatalogPack } from './catalog';
import { useNewGameLogo } from './new-game-logo';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { StyleStep } from './StyleStep';
import { GenreFooter } from './GenreFooter';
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

const SOUND_KINDS = ['music', 'sfx', 'voice'];

const testState: { step: StepKey; picks: NewGameChoices; sessionId?: string } = {
  step: 'genre',
  picks: {},
};
let testApiRegistered = false;

export function NewGameScreen({ visible = true }: { visible?: boolean }) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [choices, setChoices] = useState<NewGameChoices>({});
  const [camera, setCamera] = useState<string>();
  const [fonts, setFonts] = useState<NonNullable<ScopeChoices['fonts']>>({});
  const [assetPicks, setAssetPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundPicks, setSoundPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundRatings, setSoundRatings] = useState<SoundRatings>({});
  const [soundSearch, setSoundSearch] = useState('');
  const [soundQuery, setSoundQuery] = useState('');
  const [assetPath, setAssetPath] = useState<readonly string[]>();
  const [soundPath, setSoundPath] = useState<readonly string[]>(['audio']);
  const browser = useRef<HTMLDivElement>(null);
  const adjust = useMemo(() => {
    const result = emptyAdjustSelection();
    for (const { id } of [...assetPicks, ...soundPicks]) result.asset[id] = 'want';
    for (const { id, kind } of Object.values(soundRatings)) if (kind) result.asset[id] = kind;
    return result;
  }, [assetPicks, soundPicks, soundRatings]);
  const soundPacks = useRef(new Map<string, string>());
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
  const soundStep = step === 'sound';
  const assetStep = step === 'adjust' || soundStep;
  const picks = step === 'sound' ? soundPicks : assetPicks;
  const setPicks = step === 'sound' ? setSoundPicks : setAssetPicks;
  const selectedFamily = families.find(({ id }) => id === choices.family?.picks[0]);
  const vibe = choiceLabels('vibe', choices.vibe)[0] ?? choices.vibe?.other;
  const logoLook = {
    lookId: choices.family?.picks[0],
    vibe: [choices.family?.other, vibe].filter(Boolean).join(', ').slice(0, 200) || undefined,
  };
  const titleSuggestion = suggestedGameTitle(choices);
  const logo = useNewGameLogo(step === 'logo' && visible, titleSuggestion, logoLook);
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
    const logoSelection = await logo.finishSelection(title);
    try {
      gameId = await ensureGame(choices, { title, logo: logoSelection });
      const inventory = await loadAdjustInventory(adjust, adjustStyles, true, { assetPacks: soundPacks.current });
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

  useEffect(() => {
    const timeout = window.setTimeout(() => setSoundQuery(soundSearch), 250);
    return () => window.clearTimeout(timeout);
  }, [soundSearch]);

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
    else go(STEP_ORDER[stepIndex - 1]!);
  };

  if (step === 'logo') {
    return (
      <LogoStep
        model={logo}
        visible={visible}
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
  const genre = step === 'genre' ? STATIC_STEPS.genre : undefined;
  const genreFull = genre !== undefined && count >= genre.max;
  const canvasHeader = genre !== undefined || soundStep;
  const next = () => go(STEP_ORDER[stepIndex + 1] ?? 'talk');
  const soundNotes = soundReviewNotes(soundRatings);
  const rateSound = (items: readonly AssetBrowserItem[], vote?: AssetBrowserVote | null, note?: string) => {
    const updated = { ...soundRatings };
    const at = new Date().toISOString();
    for (const { id, name, image } of items) {
      const kind = vote === undefined ? updated[id]?.kind : (vote ?? undefined);
      const text = note === undefined ? updated[id]?.note : note;
      if (kind || text) updated[id] = { id, name, image, kind, note: text, at, pending: false };
      else delete updated[id];
    }
    if ([scopeChoicesFrom(choices).other, ...soundReviewNotes(updated)].filter(Boolean).join('\n').length > 2000)
      return false;
    for (const { id, packId } of items) if (packId) soundPacks.current.set(id, packId);
    setSoundRatings(updated);
    return true;
  };
  const dots = (
    <GlassStepDots appearance={canvasHeader ? 'canvas' : 'new-game'} step={stepIndex + 1} total={STEP_ORDER.length} />
  );

  return (
    <section
      className={`new-game-screen${assetStep ? ' new-game-asset-step' : ''}`}
      data-step={step}
      onKeyDown={canvasHeader ? activateGlassOnEnter : undefined}
    >
      {step === 'adjust' ? (
        <header className="new-asset-head">
          <GlassOrb aria-label="Back" onClick={back}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
          <div>
            <h1>Assets</h1>
            {dots}
          </div>
          <GlassOrb aria-label={picks.length ? 'Next' : 'Skip'} tone="info" onClick={next} disabled={!!previewId}>
            <CatalogueIcon name="chevronRight" size={20} />
          </GlassOrb>
        </header>
      ) : (
        <header className={canvasHeader ? 'new-game-head new-canvas-head' : 'new-game-head'}>
          <div className="new-head-back">
            {canvasHeader ? (
              <GlassOrb size="md" aria-label="Back" onClick={back} disabled={finishing}>
                <Icon name="caretLeft" />
              </GlassOrb>
            ) : (
              <GlassButton className="new-back" size="sm" onClick={back} disabled={finishing}>
                Back
              </GlassButton>
            )}
          </div>
          <h1>
            {step === 'talk'
              ? 'Talk it through'
              : step === 'fonts'
                ? 'Fonts'
                : soundStep
                  ? 'Sound'
                  : step === 'summary'
                    ? 'Start with'
                    : current?.title}
          </h1>
          {dots}
        </header>
      )}

      <div
        className="new-game-body"
        style={{ '--new-color': STEP_COLORS[step as ChoiceKey] } as CSSProperties & { '--new-color'?: string }}
      >
        {step === 'talk' ? (
          <TalkStep
            choices={choices}
            fonts={fonts}
            camera={camera}
            title={logo.confirmed?.title}
            soundNotes={soundNotes}
            onFinish={finish}
            onSession={(sessionId) => {
              testState.sessionId = sessionId;
            }}
          />
        ) : assetStep ? (
          <>
            <div
              className={soundStep ? 'new-asset-browser new-sound-browser' : 'new-asset-browser'}
              ref={browser}
              hidden={!!previewId}
            >
              {soundStep && (
                <CatalogueSearch
                  searchLabel="Search music and sound effects"
                  value={soundSearch}
                  onChange={setSoundSearch}
                />
              )}
              <AssetBrowser
                key={step}
                surface="newgame"
                use="in-game"
                initialPath={soundStep ? soundPath : (assetPath ?? initialVisualPath(selectedFamily?.familyId))}
                onPathChange={soundStep ? setSoundPath : setAssetPath}
                query={soundStep ? soundQuery : undefined}
                kinds={soundStep ? SOUND_KINDS : undefined}
                audioLayout={soundStep || undefined}
                soundRatings={soundStep ? soundRatings : undefined}
                onSoundRate={soundStep ? rateSound : undefined}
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
            assetPacks={soundPacks.current}
            allowAiGenerated={true}
            onEdit={() => go('adjust')}
            onReady={setSummaryReady}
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
            {!genre && <p className="new-ask">{current?.ask}</p>}
            {!genre && current?.hint && <p className="new-hint">{current.hint}</p>}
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
                {current?.options.map((item) => {
                  const pressed = selected?.picks.includes(item.id) ?? false;
                  return (
                    <OptionTile
                      key={item.id}
                      {...item}
                      pressed={pressed}
                      glossy={Boolean(genre)}
                      disabled={item.disabled || (genreFull && !pressed)}
                      limitFeedback={limitFeedback}
                      onToggle={() => toggle(current.key, item.id, current.max)}
                    />
                  );
                })}
                {current && current.key !== 'world' ? (
                  <OtherTile
                    title={current.title}
                    value={selected?.other}
                    full={count >= current.max}
                    glossy={Boolean(genre)}
                    disabled={genreFull && !selected?.other}
                    limitFeedback={limitFeedback}
                    onFull={rejectLimit}
                    onChange={(other) =>
                      setChoice(current.key, { picks: selected?.picks ?? [], ...(other ? { other } : {}) })
                    }
                  />
                ) : null}
              </div>
            )}
            {current?.key === 'vibe' && <GlassSelectionDots count={count} max={current.max} className="sr" />}
          </>
        )}
      </div>

      {genre ? (
        <GenreFooter
          count={count}
          onSkip={() => {
            if (count) setChoice('genre', { picks: [] });
            next();
          }}
          onNext={next}
        />
      ) : soundStep && !previewId ? (
        <footer className="new-game-foot">
          <GlassButton className="new-sound-skip" size="lg" onClick={next}>
            Skip
          </GlassButton>
          <GlassButton
            className="new-sound-next"
            tone="info"
            size="lg"
            shape="compact-orb"
            aria-label="Next"
            onClick={next}
          >
            <Icon name="arrowRight" />
          </GlassButton>
        </footer>
      ) : step !== 'talk' && !assetStep ? (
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

function soundReviewNotes(ratings: SoundRatings): string[] {
  const tracksByNote = new Map<string, string[]>();
  for (const { id, name, note } of Object.values(ratings)) {
    if (!note) continue;
    const names = tracksByNote.get(note) ?? [];
    names.push(`${name} [${id}]`);
    tracksByNote.set(note, names);
  }
  return [...tracksByNote].map(([note, tracks]) => `Sound (${tracks.join(', ')}): ${note}`);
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
  soundNotes,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  camera?: string;
  title?: string;
  soundNotes: readonly string[];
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
  const scopeChoices = scopeChoicesFrom(choices, camera, Object.keys(fonts).length ? fonts : undefined, title);
  const context = [scopeChoices.other, ...soundNotes].filter(Boolean).join('\n');
  if (context.length > 2000) {
    return <p role="alert">Go back and shorten your custom answers to fit everything in the brief.</p>;
  }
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
        choices={{ ...scopeChoices, ...(context && { other: context }) }}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
