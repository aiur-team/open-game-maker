import { useMemo, useState } from 'react';
import {
  CatalogueIcon,
  GlassBackgroundPreview,
  GlassBoardButton,
  GlassBoardDots,
  GlassButton,
  GlassLogoPreview,
  GlassPinnedNav,
  GlassSegmented,
} from '../../components/glass';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { useSession } from '../../lib/api/session';
import { ImageChat } from './ImageChat';
import { BoardBackIcon } from './NewGameFrame';
import type { NewGameImages } from './new-game-images';
import './logo-step.css';

type Tab = 'logo' | 'background';
const tabs = [
  { value: 'logo', label: 'Logo' },
  { value: 'background', label: 'Background' },
];

/** Kevin, 2026-12-20: one step with a Logo tab and then a Background tab, each its own conversation (NgLogo board). */
export function LogoStep({
  model,
  step,
  total,
  onBack,
  onContinue,
}: {
  model: NewGameImages;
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
  const [tab, setTab] = useState<Tab>('logo');
  const [logoHidden, setLogoHidden] = useState(false);
  const working = (thread: { turns: NewGameImages['turns'] }) =>
    thread.turns.some(({ id, status }) => id !== 0 && (status === 'sending' || status === 'pending'));
  const thread = tab === 'logo' ? model : model.background;

  // Leaving the Logo tab by any route confirms the logo on screen, so Finish saves the one under the background.
  const showTab = (next: Tab) => {
    if (tab === 'logo' && next === 'background') model.confirm(model.selected ? 'next' : 'skip');
    setTab(next);
  };
  // Next on Logo moves to the Background tab; Next on Background goes on.
  const advance = (action: 'skip' | 'next') => {
    if (tab === 'logo') {
      model.confirm(action);
      setTab('background');
    } else {
      model.background.confirm(action);
      onContinue();
    }
  };
  const footer = (
    <footer className="new-logo-actions lg-foot" data-part="logo-actions">
      <GlassButton className="ogm-logo-skip" material="catalogue" onClick={() => advance('skip')}>
        Skip
      </GlassButton>
      <GlassButton
        className="ogm-logo-advance"
        tone="info"
        glow={false}
        aria-label={thread.selected ? 'Next' : 'Continue without choosing'}
        onClick={() => advance(thread.selected ? 'next' : 'skip')}
      >
        <CatalogueIcon name="forward" size={24} />
      </GlassButton>
    </footer>
  );

  return (
    <section className="new-logo-step cat rim">
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="new-logo-head" data-part="logo-head">
        <GlassBoardButton className="gb round" aria-label="Back" onClick={onBack}>
          <BoardBackIcon />
        </GlassBoardButton>
        <div className="new-logo-heading">
          <h1>{tab === 'logo' ? 'Logo' : 'Background'}</h1>
          <GlassBoardDots step={step} total={total} />
        </div>
      </GlassPinnedNav>
      <div className="new-logo-tabs">
        <GlassSegmented
          className="lg-seg"
          rim="glass"
          label="Logo or background"
          value={tab}
          options={tabs}
          onValueChange={(v) => showTab(v as Tab)}
        />
      </div>
      <ImageChat
        kind="logo"
        hidden={tab !== 'logo'}
        model={model}
        dictationTarget={dictationTarget}
        footer={tab === 'logo' && footer}
        preview={
          <GlassLogoPreview
            className="new-logo-preview"
            data-part="logo-preview"
            logo={model.selected?.url}
            title={model.title}
            working={working(model)}
          />
        }
      />
      <ImageChat
        kind="background"
        hidden={tab !== 'background'}
        model={model.background}
        dictationTarget={dictationTarget}
        footer={tab === 'background' && footer}
        preview={
          <GlassBackgroundPreview
            className="new-logo-preview"
            data-part="background-preview"
            background={model.background.selected?.url}
            logo={model.selected?.url}
            title={model.title}
            working={working(model.background)}
            logoHidden={logoHidden}
            onToggleLogo={() => setLogoHidden((hidden) => !hidden)}
          />
        }
      />
    </section>
  );
}
