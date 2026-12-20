import { useEffect, useMemo, useRef } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { LOGO_IMAGE_TYPES, LOGO_OPTION_COUNT, type ChatAttachment } from '@ogm/contracts/browser';
import {
  CatalogueIcon,
  GlassButton,
  GlassChatMessage,
  GlassComposerChrome,
  GlassLogoLoading,
  GlassLogoOption,
  GlassLogoPreview,
  GlassOrb,
  GlassPinnedNav,
  GlassStepDots,
} from '../../components/glass';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { useSession } from '../../lib/api/session';
import { logoImage, type LogoImage, type useNewGameLogo } from './new-game-logo';
import './logo-step.css';

export function LogoStep({
  model,
  step,
  total,
  onBack,
  onContinue,
}: {
  model: ReturnType<typeof useNewGameLogo>;
  step: number;
  total: number;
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
  const draft = useRef<ComposerElement | null>(null);
  // Kevin, 2026-12-20: "prompt text written or voice + optional image upload". The image travels with Generate.
  const images = useRef(new Map<string, LogoImage>());
  const keepImage = async (_jobId: string, file: File, type: string) => {
    if (!(LOGO_IMAGE_TYPES as readonly string[]).includes(type))
      throw new Error('Attach a PNG, JPEG, WebP or GIF image for the logo.');
    const id = crypto.randomUUID();
    images.current.set(id, await logoImage(file));
    return { id, kind: 'image', name: file.name || 'image', mime: 'image/webp', bytes: file.size } as ChatAttachment;
  };
  const postLogo = (text: string, ids?: string[]) => {
    if (ids && ids.length > 1) throw new Error('Attach one image for the logo.');
    return model.send(text, ids?.[0] ? images.current.get(ids[0]) : undefined);
  };
  const results = useRef<HTMLDivElement>(null);
  const resultsVersion = model.turns.map(({ id, status }) => `${id}:${status}`).join(',');
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [resultsVersion]);

  const advance = (action: 'skip' | 'next') => {
    model.confirm(action);
    onContinue();
  };
  // Kevin, 2026-12-19: "not a chat UI, more of a form": one description field, sent by Generate.
  const generate = () => {
    const composer = draft.current;
    if (composer?.value.trim() || composer?.attachments.length) void composer.send();
    else void model.send('');
  };
  // Newest generations first, as one grid of options.
  const turns = [...model.turns].reverse();
  // Kevin, 2026-12-20: "just show. loading animation in it": each logo shows as soon as it is ready, and the rest of
  // its round holds its place with a loading tile.
  const tiles = turns.flatMap(({ id, batch, status }) => {
    const ready = (batch?.options ?? []).map((option) => ({ ...option, requestId: batch!.id }));
    const loading = status === 'sending' || status === 'pending' ? Math.max(LOGO_OPTION_COUNT - ready.length, 0) : 0;
    return [...ready, ...Array.from({ length: loading }, (_, index) => ({ loading: `${id}:${index}` }))];
  });
  const generating = turns.filter(({ status }) => status === 'sending' || status === 'pending').length;
  let position = 0;

  return (
    <section className="new-logo-step">
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="new-logo-head" data-part="logo-head">
        <GlassOrb className="new-logo-back" size="sm" aria-label="Back" onClick={onBack}>
          <CatalogueIcon name="logoBack" size={20} />
        </GlassOrb>
        <div className="new-logo-heading">
          <h1>Logo</h1>
          <GlassStepDots step={step} total={total} />
        </div>
      </GlassPinnedNav>
      <div className="new-logo-layout">
        <GlassLogoPreview
          className="new-logo-preview"
          data-part="logo-preview"
          logo={model.selected?.url}
          title={model.title}
        />
        <div className="new-logo-controls">
          <div className="new-logo-results" ref={results}>
            {turns.map((turn) => (
              <LogoStatus key={turn.id} turn={turn} model={model} />
            ))}
            {generating > 0 && (
              <span className="new-logo-generating" role="status">
                Generating logos…
              </span>
            )}
            {tiles.length > 0 && (
              <div className="new-logo-options" role="group" aria-label="Generated logos" data-part="logo-options">
                {tiles.map((tile) =>
                  'loading' in tile ? (
                    <GlassLogoLoading key={`loading:${tile.loading}`} />
                  ) : (
                    <GlassLogoOption
                      key={`${tile.requestId}:${tile.index}`}
                      logo={tile.url}
                      label={`Logo option ${++position}`}
                      selected={model.selected?.index === tile.index && model.selected.requestId === tile.requestId}
                      onSelect={() => model.select(tile.requestId, tile.index)}
                    />
                  ),
                )}
              </div>
            )}
          </div>
          <div className="new-logo-form" data-part="logo-compose">
            <GlassComposerChrome className="new-logo-composer">
              <AiurComposer
                jobId="new-game-logo"
                placeholder="Describe your logo"
                dictationTarget={dictationTarget}
                draftRef={draft}
                uploadAttachment={keepImage}
                postText={(_id, text, ids) => postLogo(text, ids)}
              />
            </GlassComposerChrome>
            {/* One request per tap: Generate waits only until the service has taken the last one. */}
            <GlassButton
              className="new-logo-generate"
              size="sm"
              disabled={model.turns.at(-1)?.status === 'sending'}
              onClick={generate}
            >
              Generate
            </GlassButton>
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

function LogoStatus({ turn, model }: { turn: LogoModel['turns'][number]; model: LogoModel }) {
  return (
    <>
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
