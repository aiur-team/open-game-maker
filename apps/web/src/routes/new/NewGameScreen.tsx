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
  GlassPickCapacity,
  GlassTag,
  type AssetBrowserItem,
} from '../../components/glass';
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
import { adjustStyleChoices, styleChoices, useCatalog } from './catalog';
import { NewGameFrame } from './NewGameFrame';
import { useNewGameLogo } from './new-game-logo';
import { OptionTile } from './OptionTile';
import { OtherTile } from './OtherTile';
import { saveSoundDislikes } from './sound-review';
import { StyleStep } from './StyleStep';
import { GenreFooter } from './GenreFooter';
import {
  STEP_ORDER,
  STATIC_STEPS,
  choiceLabels,
  customScopeAnswerLimit,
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
import './new-wizard-header.css';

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

export function NewGameScreen({
  visible = true,
  canAnswerCommands = false,
}: {
  visible?: boolean;
  canAnswerCommands?: boolean;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [choices, setChoices] = useState<NewGameChoices>({});
  const [camera, setCamera] = useState<string>();
  const [lookPickerFamilyId, setLookPickerFamilyId] = useState<string>();
  const [fonts, setFonts] = useState<NonNullable<ScopeChoices['fonts']>>({});
  const [assetPicks, setAssetPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundPicks, setSoundPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundRatings, setSoundRatings] = useState<SoundRatings>({});
  const soundReviewSnapshot = useRef<SoundRatings | null>(null);
  const settledSoundDislikes = useRef(new Set<string>());
  const [soundReviewsLocked, setSoundReviewsLocked] = useState(false);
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
  const alternateLook =
    lookPickerFamilyId && lookPickerFamilyId !== selectedFamily?.familyId
      ? catalog.data?.find(({ id }) => id === lookPickerFamilyId)?.label
      : undefined;
  const lookLabel = alternateLook ?? selectedFamily?.familyLabel ?? selectedFamily?.label;
  const vibe = choiceLabels('vibe', choices.vibe)[0] ?? choices.vibe?.other;
  const logoLook = {
    lookId: choices.family?.picks[0],
    vibe: [choices.family?.other, vibe].filter(Boolean).join(', ').slice(0, 200) || undefined,
  };
  const titleSuggestion = suggestedGameTitle(choices);
  const logo = useNewGameLogo(step === 'logo' && visible, titleSuggestion, logoLook);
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
      : stepDefinition(step);
  const selected = current ? (choices[current.key] ?? { picks: [] }) : undefined;
  const count = selected ? selected.picks.length + (selected.other ? 1 : 0) : 0;
  const genre = step === 'genre';
  const genreFull = genre && count >= STATIC_STEPS.genre.max;
  const soundNotes = soundReviewNotes(soundRatings);
  const otherMaxLength = current ? customScopeAnswerLimit(choices, current.key, soundNotes) : undefined;
  const rateSound = (items: readonly AssetBrowserItem[], vote?: AssetBrowserVote | null, note?: string) => {
    if (soundReviewSnapshot.current) return false;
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
  const next = () => go(STEP_ORDER[stepIndex + 1] ?? 'talk');
  const editAdjust = () => go('adjust');
  const skip = () => {
    if (current) {
      setChoice(current.key, { picks: [] });
      if (current.key === 'family') {
        setCamera(undefined);
        setLookPickerFamilyId(undefined);
        setAssetPath(undefined);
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
      adjust: 'Assets',
    }[step as 'talk' | 'fonts' | 'sound' | 'summary' | 'adjust'] ??
    current?.title ??
    '';

  return (
    <NewGameFrame
      step={step}
      index={stepIndex}
      title={title}
      back={back}
      finishing={finishing}
      assetAdvance={
        step === 'adjust' ? { label: picks.length ? 'Next' : 'Skip', onClick: next, disabled: !!previewId } : undefined
      }
      footer={
        genre ? (
          <GenreFooter count={count} onSkip={skip} onNext={next} />
        ) : soundStep ? (
          !previewId && (
            <footer className="new-game-foot">
              <GlassButton className="new-sound-skip" material="catalogue" size="lg" onClick={next}>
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
          )
        ) : step !== 'talk' && !assetStep ? (
          <footer className="new-game-foot">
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
              tone="info"
              size="lg"
              aria-label="Next"
              disabled={step === 'summary' && !summaryReady}
              onClick={next}
            >
              <CatalogueIcon name="forward" size={24} />
            </GlassButton>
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
            fonts={fonts}
            lookLabel={lookLabel}
            camera={camera}
            canAnswerCommands={canAnswerCommands}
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
                soundReviewsLocked={soundStep && soundReviewsLocked}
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
            onEdit={editAdjust}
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
                  setAssetPath(undefined);
                  setChoices((currentChoices) => ({
                    ...currentChoices,
                    family: { picks: [], ...(other ? { other } : {}) },
                  }));
                }}
                onSelect={(id, camera, pickerFamilyId) => {
                  setCamera(camera);
                  setLookPickerFamilyId(pickerFamilyId);
                  if (id !== choices.family?.picks[0]) setAssetPath(undefined);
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
                      glossy={genre}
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
                    glossy={genre}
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
  title,
  soundNotes,
  onFinish,
  onSession,
}: {
  choices: NewGameChoices;
  fonts: NonNullable<ScopeChoices['fonts']>;
  lookLabel?: string;
  camera?: string;
  canAnswerCommands: boolean;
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
    const labels = key === 'family' && lookLabel ? [lookLabel] : choiceLabels(key, choice);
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
        <div className="talk-picks" role="group" aria-label="Your picks">
          {rows.flatMap((row) => row.labels.map((label) => <GlassTag key={`${row.key}-${label}`}>{label}</GlassTag>))}
        </div>
      ) : null}
      <ScopeChat
        gameId="new-draft"
        choices={{ ...scopeChoices, ...(context && { other: context }) }}
        canAnswerCommands={canAnswerCommands}
        onFinish={onFinish}
        onSession={onSession}
      />
    </>
  );
}
