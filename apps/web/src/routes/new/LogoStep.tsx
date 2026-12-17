import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CatalogueIcon,
  GlassButton,
  GlassChatMessage,
  GlassComposerChrome,
  GlassLogoFontChip,
  GlassLogoOption,
  GlassLogoPreview,
  GlassOrb,
  GlassPinnedNav,
  GlassStepDots,
} from '../../components/glass';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { useSession } from '../../lib/api/session';
import { LogoFontsDialog } from './LogoFontsDialog';
import type { LogoFontFeedback, useNewGameLogo } from './new-game-logo';
import './logo-step.css';

export function LogoStep({
  model,
  step,
  total,
  visible = true,
  onBack,
  onContinue,
}: {
  model: ReturnType<typeof useNewGameLogo>;
  step: number;
  total: number;
  visible?: boolean;
  onBack(): void;
  onContinue(): void;
}) {
  const { data: session } = useSession();
  const creatorId = session?.user?.id;
  // Reuse the pre-draft dictation target, which cannot start or post to the Talk interview.
  const dictationTarget = useMemo(
    () =>
      creatorId
        ? { kind: 'scope' as const, game_id: 'new-draft', session_id: 'new-draft', creator_id: creatorId }
        : undefined,
    [creatorId],
  );
  const [choosingFonts, setChoosingFonts] = useState(false);
  if (!visible && choosingFonts) setChoosingFonts(false);
  const history = useRef<HTMLDivElement>(null);
  const historyVersion = model.turns.map(({ id, status }) => `${id}:${status}`).join(',');
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [historyVersion]);

  const advance = (action: 'skip' | 'next') => {
    model.confirm(action);
    onContinue();
  };

  const recentFonts = model.turns.at(-1)?.fonts;
  const showDraftFonts =
    model.fonts.like?.id !== recentFonts?.like?.id || model.fonts.dislike?.id !== recentFonts?.dislike?.id;

  return (
    <section className="new-logo-step">
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="new-logo-head" data-part="logo-head" inert={choosingFonts}>
        <GlassOrb className="new-logo-back" size="sm" aria-label="Back" onClick={onBack}>
          <CatalogueIcon name="logoBack" size={20} />
        </GlassOrb>
        <div className="new-logo-heading">
          <h1>Logo</h1>
          <GlassStepDots step={step} total={total} />
        </div>
      </GlassPinnedNav>
      <div className="new-logo-layout" inert={choosingFonts}>
        <GlassLogoPreview
          className="new-logo-preview"
          data-part="logo-preview"
          logo={model.selected?.url}
          title={model.title}
        />
        <div className="new-logo-controls">
          <div className="new-logo-history lg-history" role="log" aria-label="Logo chat" ref={history}>
            <div className="new-logo-thread thread lg-thread">
              {model.turns.map((turn) => (
                <LogoTurn
                  key={turn.id}
                  turn={turn}
                  model={model}
                  showProgress={turn.id !== 0 || model.turns.length === 1}
                />
              ))}
            </div>
          </div>
          <div className="new-logo-compose lg-compose" data-part="logo-compose">
            {showDraftFonts && (model.fonts.like || model.fonts.dislike) && (
              <div className="new-logo-draft-fonts">
                <FontChips fonts={model.fonts} />
                <GlassButton size="sm" onClick={() => void model.send('')}>
                  Send fonts
                </GlassButton>
              </div>
            )}
            <GlassOrb
              className="new-logo-fonts"
              aria-label="Fonts from the catalogue"
              onClick={() => setChoosingFonts(true)}
            >
              <CatalogueIcon name="logoFonts" size={22} />
            </GlassOrb>
            <GlassComposerChrome
              className="new-logo-composer"
              data-persistent-actions=""
              data-unavailable-voice-label="Live voice unavailable for logo chat"
            >
              <AiurComposer
                jobId="new-game-logo"
                placeholder="Describe your logo"
                dictationTarget={dictationTarget}
                attachmentsEnabled={false}
                postText={(_id, text) => model.send(text)}
              />
            </GlassComposerChrome>
          </div>
          <footer className="new-logo-actions lg-foot" data-part="logo-actions">
            <GlassButton className="ogm-logo-skip" material="catalogue" onClick={() => advance('skip')}>
              Skip
            </GlassButton>
            <GlassButton
              className="ogm-logo-advance"
              tone="info"
              glow={false}
              aria-label={model.selected ? 'Next' : 'Continue without choosing'}
              onClick={() => advance(model.selected ? 'next' : 'skip')}
            >
              <CatalogueIcon name="forward" size={24} />
            </GlassButton>
          </footer>
        </div>
      </div>
      {visible && choosingFonts && (
        <LogoFontsDialog
          value={model.fonts}
          onClose={() => setChoosingFonts(false)}
          onAttach={(fonts) => {
            model.setFonts(fonts);
            setChoosingFonts(false);
          }}
        />
      )}
    </section>
  );
}

type LogoModel = ReturnType<typeof useNewGameLogo>;

const failureMessages: Record<string, string> = {
  not_configured: 'Logo generation is not set up on this server. Skip for now.',
  service_unavailable: 'The logo service is unavailable. Try again later or skip for now.',
  hourly_limit: 'You reached the hourly logo limit. Try again later or skip for now.',
  daily_limit: 'The daily logo limit has been reached. Try again later or skip for now.',
  timed_out: 'Logo generation timed out. Retry or skip for now.',
  invalid_image: 'The logo image could not be used. Retry or skip for now.',
  storage_unavailable: 'The logo could not be saved. Retry or skip for now.',
  not_queued: 'The logo request could not be started. Retry later or skip for now.',
  not_completed: 'The logo request could not be completed. Retry or skip for now.',
  invalid_response: 'The logo service returned an invalid response. Retry or skip for now.',
  generation_failed: 'The logo service could not generate an image. Retry or skip for now.',
  connection: 'Could not reach the logo service. Check your connection and retry.',
  not_allowed: 'Your account cannot generate logos. Skip for now or ask an administrator for access.',
  rate_limited: 'Too many logo requests. Try again later or skip for now.',
  sign_in: 'Sign in again to generate logos, or skip for now.',
};

function LogoTurn({
  turn,
  model,
  showProgress,
}: {
  turn: LogoModel['turns'][number];
  model: LogoModel;
  showProgress: boolean;
}) {
  const batch = turn.batch;
  const options = batch?.options ?? [];
  return (
    <>
      {(turn.text || turn.fonts?.like || turn.fonts?.dislike) && (
        <GlassChatMessage tone="self" className="new-logo-message lg-me">
          {turn.text && <span>{turn.text}</span>}
          {turn.fonts && <FontChips fonts={turn.fonts} />}
        </GlassChatMessage>
      )}
      {batch && options.length > 0 && (
        <GlassChatMessage tone="agent" className="new-logo-response lg-a">
          <div className="new-logo-options lg-gen" role="group" aria-label="Generated logos" data-part="logo-options">
            {options.map(({ index, url }, position) => (
              <GlassLogoOption
                key={index}
                logo={url}
                label={`Logo option ${position + 1}`}
                selected={model.selected?.index === index && model.selected.requestId === batch.id}
                onSelect={() => model.select(batch.id, index)}
              />
            ))}
          </div>
        </GlassChatMessage>
      )}
      {showProgress && (turn.status === 'sending' || turn.status === 'pending') && (
        <GlassChatMessage tone="system" role="status">
          {turn.status === 'sending' ? (
            'Connecting to the logo service…'
          ) : (
            <>
              <span>Generating logos…</span>{' '}
              <span>This can take up to 20 minutes. You can skip and continue while they generate.</span>
            </>
          )}
        </GlassChatMessage>
      )}
      {turn.status === 'failed' && (
        <GlassChatMessage tone="agent" className="new-logo-message">
          {turn.signInRequired ? (
            <span role="status">
              <a href="/signin?reauth=1" target="_blank" rel="noopener">
                Sign in again in a new tab
              </a>
              . Return here when you’re done.
            </span>
          ) : (
            <span role="status">
              {turn.reason && Object.hasOwn(failureMessages, turn.reason)
                ? failureMessages[turn.reason]
                : failureMessages.generation_failed}
            </span>
          )}
          <GlassButton size="sm" disabled={turn.fetching} onClick={() => model.retry(turn.id)}>
            Retry
          </GlassButton>
        </GlassChatMessage>
      )}
    </>
  );
}

function FontChips({ fonts }: { fonts: LogoFontFeedback }) {
  if (!fonts.like && !fonts.dislike) return null;
  return (
    <div className="new-logo-font-chips fchips">
      {fonts.like && <GlassLogoFontChip preference="like" font={fonts.like.label} />}
      {fonts.dislike && <GlassLogoFontChip preference="dislike" font={fonts.dislike.label} />}
    </div>
  );
}
