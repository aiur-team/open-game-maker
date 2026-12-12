import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PROFILES, type PortableCapability } from '@ogm/contracts/browser';
import type {
  ExportBlocker,
  ExportCompat,
  ExportMode,
  ExportResponse,
  HandheldFirmware,
} from '@ogm/contracts/handheld';

import { GlassButton, GlassProgress, GlassRowButton, GlassRowList, GlassSegmented } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { MenuPanel } from '../game-menu/family/MenuPanel';
import { moveMenuFocus } from '../game-menu/family/menu-focus';
import { createExport, downloadPath, ExportError, getCompat } from './api';
import { CompatCheck } from './CompatCheck';
import { DevicePicker, SteamDeckSuggestion } from './DevicePicker';
import { HandheldGlyph } from './HandheldGlyph';
import { InstallGuide } from './InstallGuide';
import { SdCardExportStep } from './SdCardExportStep';
import { canWriteCard } from './SdWriter';
import { useSdCardExport } from './useSdCardExport';
import './export.css';

const target = 'miyoo-mini';
const firmwareKey = 'ogm.export.fw';
const firmwareNames: Record<HandheldFirmware, string> = {
  spruce: 'spruceOS',
  onion: 'Onion',
  allium: 'Allium',
  minui: 'MinUI',
};

interface Choice {
  compat: ExportCompat;
  mode: ExportMode;
  firmware: HandheldFirmware | undefined;
  postBlockers: Partial<Record<ExportMode, readonly ExportBlocker[]>>;
}

type Failure = { message: string; retry: 'check' | 'download' | undefined; askAgent?: boolean };

type Stage =
  | { step: 'device' | 'checking' }
  | { step: 'check'; choice: Choice }
  | { step: 'preparing'; choice: Choice }
  | { step: 'error'; failure: Failure; choice?: Choice }
  | { step: 'done'; result: ExportResponse; choice: Choice };

function originalFirmware(compat: ExportCompat) {
  try {
    const stored = localStorage.getItem(firmwareKey);
    const remembered = compat.firmwares.find((firmware) => firmware === stored);
    if (remembered) return remembered;
  } catch {
    // The default works when browser storage is unavailable.
  }
  return compat.firmwares.includes(compat.defaultFirmware) ? compat.defaultFirmware : compat.firmwares[0];
}

function failureFor(error: unknown, choice?: Choice): Failure {
  if (error instanceof ExportError) {
    if (error.code === 'no_playable_build') return { message: 'Not published yet', retry: undefined };
    if (error.code === 'not_portable') {
      return { message: 'Not built for handhelds yet', retry: undefined, askAgent: true };
    }
    if (error.status === 401) return { message: 'Sign in to download this game', retry: undefined };
    if (error.status === 403) return { message: 'This download is unavailable for your account', retry: 'check' };
    if (error.status === 429) {
      return { message: 'Too many requests. Try again in a minute.', retry: choice ? 'download' : 'check' };
    }
    if (error.code === 'player_unavailable')
      return { message: 'The handheld player is unavailable', retry: 'download' };
    if (error.code === 'rights_check_unavailable') {
      return { message: 'Could not check the game’s asset rights', retry: choice ? 'download' : 'check' };
    }
  }
  return {
    message: choice ? 'Could not prepare the card files' : 'Could not check the game',
    retry: choice ? 'download' : 'check',
  };
}

function startDownload(result: ExportResponse) {
  const link = document.createElement('a');
  link.href = downloadPath(result);
  link.download = result.fileName;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

function useDownloadAvailable(result?: ExportResponse) {
  const expiresAt = result ? Date.parse(result.expiresAt) : 0;
  const [expiredAt, setExpiredAt] = useState(0);
  useEffect(() => {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setExpiredAt(expiresAt), remaining);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  return expiresAt !== expiredAt && expiresAt > Date.now();
}

export function ExportSheet({
  gameId,
  buildId,
  isOwner,
  requires3d,
  deckRequirements,
  isGbaRom,
  onBack,
  onClose,
  onAskAgent,
  onReport,
}: {
  gameId: string;
  buildId: string;
  isOwner: boolean;
  requires3d: boolean;
  deckRequirements?: readonly PortableCapability[];
  isGbaRom: boolean;
  onBack(): void;
  onClose?(): void;
  onAskAgent?(): void;
  onReport?(): void;
}) {
  const [stage, setStage] = useState<Stage>({ step: 'device' });
  const [firmwareOpen, setFirmwareOpen] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const downloadRef = useRef<HTMLButtonElement>(null);
  const writeRef = useRef<HTMLButtonElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const firmwareRef = useRef<HTMLButtonElement>(null);
  const modeChoices = useRef<HTMLDivElement>(null);
  const downloadAvailable = useDownloadAvailable(stage.step === 'done' ? stage.result : undefined);
  const card = useSdCardExport(
    async (firmware, signal) => {
      if (stage.step !== 'done') return;
      const choice = { ...stage.choice, firmware };
      const result = await prepareExport(choice.mode, firmware, signal);
      if (signal.aborted) return;
      if (result.buildId !== buildId) {
        changedBuild();
        return;
      }
      setStage({ step: 'done', result, choice });
      return result;
    },
    (error) => failureFor(error, stage.step === 'done' ? stage.choice : undefined).message,
  );
  const sd = card.stage;
  const pickingCard = sd.step === 'picking' || sd.step === 'cancelling';
  const showInstallGuide = sd.step === 'idle' || pickingCard;

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (stage.step === 'device' || sd.step === 'picking') return;
    (downloadRef.current ?? writeRef.current ?? primaryRef.current ?? backRef.current)?.focus();
  }, [stage.step, sd.step]);

  function back() {
    if (stage.step === 'device') return onBack();
    if (sd.step !== 'idle') return card.reset();
    pending.current?.abort();
    pending.current = null;
    setFirmwareOpen(false);
    const choice = stage.step !== 'check' && 'choice' in stage ? stage.choice : undefined;
    setStage(choice ? { step: 'check', choice } : { step: 'device' });
  }

  const changedBuild = () =>
    setStage({
      step: 'error',
      failure: { message: 'The published game changed. Select the game again.', retry: undefined },
    });

  async function prepareExport(mode: ExportMode, firmware: HandheldFirmware, signal: AbortSignal) {
    const result = await createExport(gameId, { target, mode, firmware }, signal);
    if (result.gameId !== gameId || result.mode !== mode || result.firmware !== firmware || result.target !== target) {
      throw new Error('Unexpected export response');
    }
    return result;
  }

  async function check() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setStage({ step: 'checking' });
    try {
      const compat = await getCompat(gameId, target, request.signal);
      if (request.signal.aborted) return;
      if (compat.buildId !== buildId || compat.target !== target) return changedBuild();
      setStage({
        step: 'check',
        choice: { compat, mode: 'personal', firmware: originalFirmware(compat), postBlockers: {} },
      });
    } catch (error) {
      if (!request.signal.aborted) setStage({ step: 'error', failure: failureFor(error) });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  async function download(choice: Choice) {
    if (pending.current || !choice.firmware) return;
    const request = new AbortController();
    pending.current = request;
    setStage({ step: 'preparing', choice });
    try {
      const result = await prepareExport(choice.mode, choice.firmware, request.signal);
      if (request.signal.aborted) return;
      if (result.buildId !== buildId) return changedBuild();
      startDownload(result);
      setStage({ step: 'done', result, choice });
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ExportError && error.status === 409 && error.blockers.length > 0) {
        setStage({
          step: 'check',
          choice: { ...choice, postBlockers: { ...choice.postBlockers, [choice.mode]: error.blockers } },
        });
      } else {
        setStage({ step: 'error', failure: failureFor(error, choice), choice });
      }
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      back();
      return;
    }
    moveMenuFocus(event);
  }

  const choices = (choice: Choice) => {
    const { compat, mode, firmware, postBlockers } = choice;
    const kind = compat.checks.find((item) => item.key === 'kind');
    const requiredCapability = /^requires (\S+)$/iu.exec(kind?.reason ?? '')?.[1]?.toLowerCase();
    const deckSupportsRequirements = deckRequirements
      ? deckRequirements.every((capability) => PROFILES.deck.capabilities.includes(capability))
      : !requiredCapability || PROFILES.deck.capabilities.some((capability) => capability === requiredCapability);
    const suggestDeck =
      kind?.ok === false && (requires3d || requiredCapability !== undefined) && deckSupportsRequirements;
    const rights = compat.checks.find((item) => item.key === 'rights');
    const size = compat.checks.find((item) => item.key === 'size');
    const blockers = postBlockers[mode] ?? rights?.modes[mode].blockers;
    const personalAllowed = rights?.modes.personal.allowed === true && !postBlockers.personal;
    const shareableAllowed = compat.canShare && rights?.modes.shareable.allowed === true && !postBlockers.shareable;
    // HX-20's canShare combines ownership with rights and size. Owners can inspect failed shareable rights.
    const canInspectShareable =
      shareableAllowed || (isOwner && !!(postBlockers.shareable ?? rights?.modes.shareable.blockers)?.length);
    const canDownload =
      compat.compatible &&
      kind?.ok &&
      size?.ok &&
      firmware &&
      (mode === 'personal' ? personalAllowed : shareableAllowed);
    const setMode = (value: string) => {
      if (value === 'personal' || (value === 'shareable' && canInspectShareable)) {
        setStage({ step: 'check', choice: { ...choice, mode: value } });
      }
    };
    const firmwareLabel = firmware ? firmwareNames[firmware] : undefined;

    return (
      <div
        className={`handheld-export-body handheld-export-check${kind?.ok === false ? ' handheld-export-incompatible' : ''}`}
      >
        <CompatCheck compat={compat} mode={mode} blockers={blockers} requires3d={requires3d} isGbaRom={isGbaRom} />
        {suggestDeck ? <SteamDeckSuggestion /> : null}
        {kind?.ok ? (
          <div className="handheld-export-choices">
            <div className="handheld-export-segment" ref={modeChoices}>
              <div className="handheld-export-caption" aria-hidden="true">
                Who it's for
              </div>
              <GlassSegmented
                label="Who it's for"
                value={mode}
                options={[
                  { value: 'personal', label: 'For my devices' },
                  {
                    value: 'shareable',
                    label: 'Shareable',
                    disabled: !canInspectShareable,
                    ariaLabel: !isOwner && !compat.canShare ? 'Shareable needs owner' : undefined,
                  },
                ]}
                onValueChange={setMode}
              />
            </div>
            {firmwareLabel ? (
              <GlassRowList>
                <GlassRowButton
                  ref={firmwareRef}
                  aria-label={`Card system: ${firmwareLabel}`}
                  aria-expanded={firmwareOpen}
                  onClick={() => setFirmwareOpen(!firmwareOpen)}
                >
                  <HandheldGlyph name="card" />
                  <span className="ogm-list-title">Card system</span>
                  <span className="ogm-list-value">{firmwareLabel}</span>
                  <Icon name="caretRight" />
                </GlassRowButton>
                {firmwareOpen ? (
                  <div role="group" aria-label="Card system options">
                    {compat.firmwares.map((option) => (
                      <GlassRowButton
                        key={option}
                        aria-pressed={option === firmware}
                        onClick={() => {
                          try {
                            localStorage.setItem(firmwareKey, option);
                          } catch {
                            // The current selection works without browser storage.
                          }
                          setStage({ step: 'check', choice: { ...choice, firmware: option } });
                          setFirmwareOpen(false);
                          firmwareRef.current?.focus();
                        }}
                      >
                        <span className="ogm-list-title">{firmwareNames[option]}</span>
                      </GlassRowButton>
                    ))}
                  </div>
                ) : null}
              </GlassRowList>
            ) : null}
          </div>
        ) : null}
        <div className="handheld-export-footer handheld-export-download">
          {canDownload ? (
            <GlassButton ref={downloadRef} tone="go" size="lg" block onClick={() => void download(choice)}>
              <Icon name="download" />
              Download
            </GlassButton>
          ) : mode === 'shareable' && blockers?.length && personalAllowed ? (
            <GlassButton
              ref={primaryRef}
              block
              onClick={() => {
                setMode('personal');
                modeChoices.current?.querySelector('button')?.focus();
              }}
            >
              Use For my devices
            </GlassButton>
          ) : kind?.ok === false ? (
            <>
              {!suggestDeck && isOwner && onAskAgent ? (
                <GlassButton block onClick={onAskAgent}>
                  Ask the agent
                </GlassButton>
              ) : null}
              <GlassButton ref={primaryRef} block onClick={back}>
                Pick another device
              </GlassButton>
            </>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <MenuPanel
      className={`handheld-export handheld-export-step-${showInstallGuide ? stage.step : `sd-${sd.step}`}`}
      title="Play on a handheld"
      label="Play on a handheld"
      onBack={back}
      backRef={backRef}
      onClose={onClose}
      onKeyDown={navigate}
    >
      {stage.step === 'device' ? (
        <div className="handheld-export-body">
          <DevicePicker onPick={() => void check()} />
        </div>
      ) : null}
      {stage.step === 'checking' || stage.step === 'preparing' ? (
        <div className="handheld-export-progress" role="status">
          <p>{stage.step === 'checking' ? 'Checking the game' : 'Preparing the card files'}</p>
          <GlassProgress
            label={stage.step === 'checking' ? 'Checking the game' : 'Preparing the card files'}
            tone="done"
          />
        </div>
      ) : null}
      {stage.step === 'check' ? choices(stage.choice) : null}
      {stage.step === 'error' ? (
        <>
          <div className="handheld-export-body">
            <p role="alert">{stage.failure.message}</p>
          </div>
          <div className="handheld-export-footer">
            {stage.failure.askAgent && isOwner && onAskAgent ? (
              <GlassButton ref={primaryRef} block onClick={onAskAgent}>
                Ask the agent
              </GlassButton>
            ) : null}
            {stage.failure.retry ? (
              <GlassButton
                ref={primaryRef}
                tone="go"
                block
                onClick={() =>
                  void (stage.failure.retry === 'download' && stage.choice ? download(stage.choice) : check())
                }
              >
                Try again
              </GlassButton>
            ) : null}
            {onReport ? (
              <GlassButton block onClick={onReport}>
                Report a problem
              </GlassButton>
            ) : null}
          </div>
        </>
      ) : null}
      {stage.step === 'done' && showInstallGuide ? (
        <>
          <div className="handheld-export-body">
            <InstallGuide result={stage.result} isGbaRom={isGbaRom} />
          </div>
          <div className="handheld-export-footer">
            {canWriteCard() && (
              <GlassButton
                ref={writeRef}
                block
                aria-disabled={pickingCard}
                onClick={() => void card.start(stage.result)}
              >
                <HandheldGlyph name="card" size={20} />
                Write to SD card
              </GlassButton>
            )}
            <GlassButton ref={primaryRef} tone="go" size="lg" block onClick={onClose ?? onBack}>
              Done
            </GlassButton>
            {downloadAvailable ? (
              <a className="handheld-export-again" href={downloadPath(stage.result)} download={stage.result.fileName}>
                Download again
              </a>
            ) : null}
          </div>
        </>
      ) : null}
      {stage.step === 'done' && (
        <SdCardExportStep
          stage={sd}
          firmwareName={sd.step === 'confirm' && sd.firmware ? firmwareNames[sd.firmware] : undefined}
          primaryRef={primaryRef}
          onContinue={() => void card.start(stage.result, sd.step === 'confirm' ? sd : undefined)}
          onCancel={card.reset}
          onDone={onClose ?? onBack}
          onReport={onReport}
        />
      )}
    </MenuPanel>
  );
}
