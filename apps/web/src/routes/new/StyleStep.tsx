import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { isSuggested, pickerFamilies, setsForFamily, type CatalogFamily, type StyleChoice } from './catalog';
import type { Option } from './options';
import { SuggestedBadge } from './SuggestedBadge';
import { FamilyStep } from './FamilyStep';
import { OtherTile } from './OtherTile';
import './style-step.css';

type View =
  { kind: 'families' } | { kind: 'grid'; familyId: string } | { kind: 'detail'; familyId: string; setId: string };

type FocusTarget = { kind: 'family' | 'set'; id: string };

export function StyleStep({
  families,
  catalogRevision,
  selected,
  selectedPickerFamilyId,
  other,
  otherMaxLength,
  suggestedTags = [],
  suggestedBy,
  onOtherChange,
  onSelect,
}: {
  families: CatalogFamily[];
  catalogRevision?: number;
  selected: string[];
  selectedPickerFamilyId?: string;
  other: string | undefined;
  otherMaxLength?: number;
  /** Use tags the picked genres suggest; matching packs and sets come first (#1540). */
  suggestedTags?: readonly string[];
  /** The picked genre those tags come from; its badge marks matching styles and sets. */
  suggestedBy?: Option;
  onOtherChange(value: string | undefined): void;
  onSelect(id: string, camera: string | undefined, pickerFamilyId: string): void;
}) {
  const [view, setView] = useState<View>({ kind: 'families' });
  const root = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<FocusTarget | undefined>(undefined);
  const openedCard = useRef<string | undefined>(undefined);
  const familyOptions = useMemo(() => pickerFamilies(families, suggestedTags), [families, suggestedTags]);
  const familyId = view.kind === 'families' ? undefined : view.familyId;
  const visibleSets = useMemo(
    () => (familyId ? setsForFamily(families, familyId, suggestedTags) : []),
    [families, familyId, suggestedTags],
  );

  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = undefined;
    root.current?.querySelector<HTMLButtonElement>(`[data-style-${target.kind}="${target.id}"]`)?.focus();
  }, [view]);

  const cycle = useCallback(
    (offset: number) => {
      if (view.kind !== 'detail' || visibleSets.length === 0) return;
      const index = visibleSets.findIndex((choice) => choice.id === view.setId);
      const next = visibleSets[(index + offset + visibleSets.length) % visibleSets.length]!;
      openedCard.current = undefined;
      setView({ ...view, setId: next.id });
    },
    [view, visibleSets],
  );

  useEffect(() => {
    if (view.kind !== 'detail') return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.matches('input, textarea, select, [contenteditable="true"]')
      )
        return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        cycle(event.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [cycle, view.kind]);

  const openFamily = (familyId: string) => {
    const choices = setsForFamily(families, familyId, suggestedTags);
    if (choices.length === 1) {
      openedCard.current = undefined;
      setView({ kind: 'detail', familyId, setId: choices[0]!.id });
      return;
    }
    setView({ kind: 'grid', familyId });
  };

  const choose = (choice: StyleChoice) => {
    const directShowcase = openedCard.current !== choice.id && choice.showcase;
    const stop = choice.showcase?.stops[0];
    const hasShowcaseMedia =
      stop?.region?.videoUrl ??
      choice.showcase?.regionVideoUrl ??
      choice.showcase?.tileVideoUrl ??
      stop?.region?.gifUrl ??
      stop?.region?.posterUrl ??
      stop?.tileFallbackUrl;
    const pack = directShowcase
      ? hasShowcaseMedia
        ? choice.packs.find((candidate) => candidate.id === choice.showcasePack)
        : undefined
      : cardPreview(choice).pack;
    const perspective = choice.perspective?.toLowerCase();
    const fallback = perspective?.startsWith('isometric')
      ? 'isometric'
      : perspective === 'topdown'
        ? 'top-down'
        : perspective === 'side'
          ? 'side'
          : perspective === '3d'
            ? '3d'
            : undefined;
    const cameras = pack?.cameras ?? [];
    const camera =
      cameras.length === 1
        ? cameras[0]
        : fallback && (cameras.length === 0 || fallback === '3d' || cameras.includes(fallback))
          ? fallback
          : undefined;
    const pickerFamilyId = view.kind === 'detail' ? view.familyId : choice.familyId;
    onSelect(choice.id, camera, pickerFamilyId);
    focusTarget.current = { kind: 'family', id: pickerFamilyId };
    setView({ kind: 'families' });
  };

  const active = view.kind === 'detail' ? visibleSets.find((choice) => choice.id === view.setId) : undefined;
  const familyLabel =
    view.kind === 'families' ? '' : (familyOptions.find((family) => family.id === view.familyId)?.label ?? 'styles');

  return (
    <div className="new-style-step" ref={root}>
      {view.kind === 'families' ? (
        <div className="new-option-grid cat" role="group" aria-label="What should it look like?" data-layout="look">
          <FamilyStep
            families={familyOptions}
            catalog={families}
            catalogRevision={catalogRevision}
            selected={selected[0]}
            selectedPickerFamilyId={selectedPickerFamilyId}
            suggestedBy={suggestedBy}
            onOpen={openFamily}
          />
          <OtherTile
            title="Style"
            value={other}
            maxLength={otherMaxLength}
            full={false}
            look
            onChange={onOtherChange}
          />
        </div>
      ) : null}

      {view.kind === 'grid' ? (
        <div className="new-style-grid-view">
          <GlassOrb
            className="new-style-icon-button tap-secondary"
            aria-label="Back to styles"
            onClick={() => {
              focusTarget.current = { kind: 'family', id: view.familyId };
              setView({ kind: 'families' });
            }}
          >
            <Icon name="arrowLeft" />
          </GlassOrb>
          <div className="new-style-set-grid" role="group" aria-label={`${familyLabel} sets`}>
            {visibleSets.map((choice) => (
              <SetTile
                key={choice.id}
                choice={choice}
                selected={selected.includes(choice.id)}
                suggestedBy={suggestedBy && isSuggested(suggestedTags)(choice) ? suggestedBy : undefined}
                onOpen={() => {
                  openedCard.current = choice.id;
                  setView({ kind: 'detail', familyId: view.familyId, setId: choice.id });
                }}
              />
            ))}
          </div>
        </div>
      ) : null}

      {view.kind === 'detail' && active ? (
        <div className="new-style-detail" role="region" aria-label={active.label}>
          <ShowcaseDetail
            key={active.id}
            choice={active}
            onPreviousStyle={() => cycle(-1)}
            onNextStyle={() => cycle(1)}
          />
          <GlassButton
            className="new-style-select"
            tone="go"
            aria-label={`Select ${active.label}`}
            aria-pressed={selected.includes(active.id)}
            onClick={() => choose(active)}
          >
            Select
          </GlassButton>
        </div>
      ) : null}
    </div>
  );
}

function cardPreview(choice: StyleChoice) {
  const firstStop = choice.showcase?.stops[0];
  const showcasePreview = firstStop?.region?.gifUrl ?? firstStop?.region?.posterUrl ?? firstStop?.tileFallbackUrl;
  if (showcasePreview) {
    return { preview: showcasePreview, pack: choice.packs.find((candidate) => candidate.id === choice.showcasePack) };
  }
  const pack = choice.packs.find((candidate) => candidate.thumbnailUrl);
  return { preview: pack?.thumbnailUrl, pack };
}

function SetTile({
  choice,
  selected,
  suggestedBy,
  onOpen,
}: {
  choice: StyleChoice;
  selected: boolean;
  suggestedBy?: Option;
  onOpen(): void;
}) {
  const { preview } = cardPreview(choice);
  return (
    <button
      className="new-style-set tap-primary"
      type="button"
      aria-label={choice.label}
      aria-pressed={selected}
      data-style-set={choice.id}
      onClick={onOpen}
    >
      {preview ? <img {...apiMediaProps(preview)} alt="" /> : <NoPicture label={choice.label} />}
      {suggestedBy ? <SuggestedBadge genre={suggestedBy} /> : null}
    </button>
  );
}

/** A set without any picture says its name; otherwise every such tile looks the same (#3653). */
function NoPicture({ label }: { label: string }) {
  return (
    <span className="new-style-no-picture">
      <Icon name="other" className="new-option-icon" />
      <span>{label}</span>
    </span>
  );
}

function ShowcaseDetail({
  choice,
  onPreviousStyle,
  onNextStyle,
}: {
  choice: StyleChoice;
  onPreviousStyle(): void;
  onNextStyle(): void;
}) {
  const [activeStop, setActiveStop] = useState(0);
  const tile = useRef<HTMLVideoElement>(null);
  const sheet = useRef<HTMLVideoElement>(null);
  const showcase = choice.showcase;

  if (!showcase) {
    const previewPack = choice.packs.find((pack) => pack.thumbnailUrl);
    const preview = previewPack?.thumbnailUrl;
    return (
      <div className="new-style-showcase-detail">
        <div className="new-style-showcase">
          <StyleArrow direction="previous" onClick={onPreviousStyle} />
          <div className="new-style-still new-style-region-track">
            {preview ? (
              <img {...apiMediaProps(preview)} alt={`${choice.label} preview`} />
            ) : (
              <NoPicture label={choice.label} />
            )}
          </div>
          <StyleArrow direction="next" onClick={onNextStyle} />
        </div>
      </div>
    );
  }

  const outlineActive = Boolean(showcase.outlineOptions && activeStop === showcase.stops.length);
  const stop = showcase.stops[Math.min(activeStop, showcase.stops.length - 1)];
  const region = stop?.region;
  const sheetMedia = outlineActive ? showcase.outlineOptions?.sheet : stop?.sheet;
  const regionVideoUrl = region?.videoUrl ?? showcase.regionVideoUrl ?? showcase.tileVideoUrl;
  const sheetVideoUrl = sheetMedia?.videoUrl ?? showcase.sheetVideoUrl;
  const regionFallbackUrl = region?.gifUrl ?? stop?.tileFallbackUrl;
  const sheetFallbackUrl = sheetMedia?.gifUrl ?? stop?.sheetFallbackUrl;
  const regionPosterUrl = region?.posterUrl;
  const sheetPosterUrl = sheetMedia?.posterUrl;
  const startSeconds = stop?.startSeconds ?? 0;

  const seek = (index: number) => {
    const next = showcase.stops[Math.min(index, showcase.stops.length - 1)];
    if (!next) return;
    setActiveStop(index);
    if (tile.current) tile.current.currentTime = next.startSeconds;
    if (sheet.current) sheet.current.currentTime = next.startSeconds;
  };

  const cycleScene = (offset: number) => {
    const count = showcase.stops.length + (showcase.outlineOptions ? 1 : 0);
    if (count === 0) return;
    seek((activeStop + offset + count) % count);
  };

  return (
    <div className="new-style-showcase-detail">
      <div className="new-style-showcase">
        <StyleArrow direction="previous" onClick={onPreviousStyle} />
        <ShowcaseTrack
          key={regionVideoUrl ?? regionFallbackUrl ?? regionPosterUrl ?? 'region'}
          className="new-style-region-track"
          label="Diorama preview"
          videoUrl={regionVideoUrl}
          fallbackUrl={regionFallbackUrl}
          posterUrl={regionPosterUrl}
          startSeconds={startSeconds}
          fallbackAlt={`${stop?.label ?? choice.label} diorama fallback`}
          videoRef={tile}
          onTimeUpdate={
            outlineActive
              ? undefined
              : () => {
                  if (
                    tile.current &&
                    sheet.current &&
                    Math.abs(tile.current.currentTime - sheet.current.currentTime) > 0.12
                  )
                    sheet.current.currentTime = tile.current.currentTime;
                }
          }
        />
        <StyleArrow direction="next" onClick={onNextStyle} />
        <ShowcaseTrack
          key={sheetVideoUrl ?? sheetFallbackUrl ?? sheetPosterUrl ?? 'sheet'}
          className="new-style-sheet-track"
          label="Sprite sheets preview"
          videoUrl={sheetVideoUrl}
          fallbackUrl={sheetFallbackUrl}
          posterUrl={sheetPosterUrl}
          startSeconds={outlineActive ? 0 : startSeconds}
          fallbackAlt={`${outlineActive ? showcase.outlineOptions?.label : (stop?.label ?? choice.label)} sprite sheets fallback`}
          videoRef={sheet}
        />
      </div>
      <div className="new-style-scene-row">
        <GlassButton
          className="new-style-scene-button"
          size="sm"
          aria-label="Previous scene"
          onClick={() => cycleScene(-1)}
        >
          <span aria-hidden="true">|‹</span>
        </GlassButton>
        <div className="new-style-stops" role="group" aria-label="Showcase regions">
          {showcase.stops.map((candidate, index) => (
            <button
              className="new-style-stop"
              type="button"
              aria-label={candidate.label}
              aria-pressed={index === activeStop}
              onClick={() => seek(index)}
              key={candidate.id}
            >
              {candidate.region?.posterUrl || candidate.region?.gifUrl || candidate.tileFallbackUrl ? (
                <img
                  {...apiMediaProps(
                    candidate.region?.posterUrl ?? candidate.region?.gifUrl ?? candidate.tileFallbackUrl,
                  )}
                  alt=""
                  loading="eager"
                  decoding="sync"
                />
              ) : null}
            </button>
          ))}
          {showcase.outlineOptions ? (
            <button
              className="new-style-stop"
              type="button"
              aria-label={showcase.outlineOptions.label}
              aria-pressed={outlineActive}
              onClick={() => seek(showcase.stops.length)}
            >
              {showcase.outlineOptions.sheet.posterUrl || showcase.outlineOptions.sheet.gifUrl ? (
                <img
                  {...apiMediaProps(showcase.outlineOptions.sheet.posterUrl ?? showcase.outlineOptions.sheet.gifUrl)}
                  alt=""
                  loading="eager"
                  decoding="sync"
                />
              ) : null}
            </button>
          ) : null}
        </div>
        <GlassButton className="new-style-scene-button" size="sm" aria-label="Next scene" onClick={() => cycleScene(1)}>
          <span aria-hidden="true">›|</span>
        </GlassButton>
      </div>
    </div>
  );
}

function StyleArrow({ direction, onClick }: { direction: 'previous' | 'next'; onClick(): void }) {
  const previous = direction === 'previous';
  return (
    <GlassOrb
      className={`new-style-icon-button new-style-style-button new-style-style-${direction} tap-secondary`}
      aria-label={`${previous ? 'Previous' : 'Next'} style`}
      onClick={onClick}
    >
      <Icon name={previous ? 'caretLeft' : 'caretRight'} />
    </GlassOrb>
  );
}

function ShowcaseTrack({
  className,
  label,
  videoUrl,
  fallbackUrl,
  posterUrl,
  startSeconds,
  fallbackAlt,
  videoRef,
  onTimeUpdate,
}: {
  className: string;
  label: string;
  videoUrl: string | undefined;
  fallbackUrl: string | undefined;
  posterUrl: string | undefined;
  startSeconds: number;
  fallbackAlt: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  onTimeUpdate?(): void;
}) {
  const [ready, setReady] = useState(false);
  const poster = apiMediaProps(posterUrl);
  return (
    <div className={`new-style-track ${className}`} data-ready={ready}>
      {fallbackUrl || posterUrl ? (
        <img
          {...apiMediaProps(fallbackUrl ?? posterUrl)}
          alt={fallbackAlt}
          onError={(event) => {
            if (poster.src && event.currentTarget.src !== new URL(poster.src, window.location.href).href) {
              event.currentTarget.crossOrigin = poster.crossOrigin ?? null;
              event.currentTarget.src = poster.src;
            }
          }}
        />
      ) : (
        <Icon name="other" />
      )}
      {videoUrl ? (
        <video
          ref={videoRef}
          {...apiMediaProps(videoUrl)}
          poster={poster.src}
          aria-label={label}
          autoPlay
          loop
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(event) => {
            event.currentTarget.currentTime = startSeconds;
          }}
          onCanPlay={() => setReady(true)}
          onError={() => setReady(false)}
          onTimeUpdate={onTimeUpdate}
        />
      ) : null}
    </div>
  );
}
