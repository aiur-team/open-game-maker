import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { asBrowserItem } from '../../components/asset-browser/data';
import {
  AnimationPreview,
  AssetPicture,
  AudioPreview,
  CatalogueDetail,
  GlassRow,
  MapPreview,
  ModelPreview,
  SheetPreview,
  UsedInBadge,
} from '../../components/glass';
import { AUTO_LOAD_BYTES } from '../../components/glass/catalogue/use-audio-tracks';
import { assetLicence } from '../catalogue/CatalogueScreen';
import {
  audioSource,
  catalogueAsset,
  catalogueMediaUrl,
  cataloguePage,
  previewUrl,
  type Asset,
} from '../catalogue/api';
import { idleClip, playableAnimations } from '../catalogue/idle-clip';
import { useAnimationRigs } from './use-animation-rigs';
import { useWaveform } from './use-waveform';
import { FlagForGame } from './FlagForGame';

const audioKinds = new Set(['music', 'sfx', 'voice']);
const pictureFormats = new Set(['png', 'webp', 'jpg', 'jpeg', 'gif', 'svg', 'avif']);
const emptyFilters = { q: '', kind: '', style: '', pack: '', license: '', rights: '' };

/** The words of a title without its number: `Footstep carpet 003` is a footstep on carpet. */
const wordsOf = (title = '') => title.replace(/\d+/g, ' ').trim().replace(/\s+/g, ' ');
/** A footstep is compared with footsteps, not with whatever sound comes first. */
async function soundsLike(words: string, filters: typeof emptyFilters, signal: AbortSignal) {
  const same = words ? await cataloguePage({ ...filters, q: words }, null, signal) : undefined;
  return same && same.assets.length > 1 ? same : cataloguePage(filters, null, signal);
}

function UsedIn({ places }: { places: Asset['usedIn'] }) {
  return (
    <>
      <UsedInBadge count={places.length} unit="place" />
      {places.map((place) => (
        <GlassRow key={`${place.file}:${place.line}`}>{place.file}</GlassRow>
      ))}
    </>
  );
}

interface Props {
  assetIdOverride?: string;
  onBack?: () => void;
  onSelectAsset?: (id: string) => void;
  /** The slug of the game it was opened from: the page also lists where that game uses it. */
  game?: string;
}

export function CatalogueDetailScreen({ assetIdOverride, onBack, onSelectAsset, game }: Props = {}) {
  const { assetId: routeAssetId = '' } = useParams();
  const assetId = assetIdOverride ?? routeAssetId;
  const [search] = useSearchParams();
  const rigId = search.get('rig') ?? '';
  const camera = search.get('camera');
  const navigate = useNavigate();
  const location = useLocation();
  const fromCatalogue = (location.state as { catalogue?: boolean } | null)?.catalogue === true;
  const [compareAsset, setCompareAsset] = useState<string>();
  const [flagging, setFlagging] = useState<string>();
  const comparing = compareAsset === assetId;
  const [audioChoice, setAudioChoice] = useState<{
    assetId: string;
    kind: 'music' | 'sfx' | 'voice';
    selected?: string;
  }>();
  const asset = useQuery({
    queryKey: ['catalogue-asset', assetId],
    queryFn: ({ signal }) => catalogueAsset(assetId, signal),
    enabled: !!assetId,
  });
  const kind = asset.data?.kind ?? '';
  const audioKind = audioChoice?.assetId === assetId ? audioChoice.kind : kind;
  const resources = useMemo(
    () =>
      (asset.data?.sourceResources ?? []).flatMap((entry) => {
        const url = catalogueMediaUrl(entry.url);
        return url ? [{ path: entry.path, url }] : [];
      }),
    [asset.data?.sourceResources],
  );
  // An audio collection card (a playlist or pack) has no sound of its own; it plays its pack's sounds.
  const collectionPack =
    asset.data?.cardType === 'collection' && audioKind === kind && !audioSource(asset.data) ? asset.data.pack.id : '';
  const peaks = useWaveform(asset.data);
  const alike = kind === 'sfx' && audioKind === kind && !collectionPack ? wordsOf(asset.data?.title) : '';
  const alternatives = useQuery({
    queryKey: ['catalogue-audio-alternatives', audioKind, collectionPack, alike],
    queryFn: ({ signal }) => soundsLike(alike, { ...emptyFilters, kind: audioKind, pack: collectionPack }, signal),
    enabled: audioKinds.has(kind),
  });
  const models = useQuery({
    queryKey: ['catalogue-related-models', asset.data?.pack.id],
    queryFn: ({ signal }) => cataloguePage({ ...emptyFilters, kind: 'model', pack: asset.data!.pack.id }, null, signal),
    enabled: kind === 'model' && !!asset.data,
  });
  const animations = useQuery({
    queryKey: ['catalogue-related-animations', asset.data?.pack.id],
    queryFn: ({ signal }) =>
      cataloguePage({ ...emptyFilters, kind: 'animation', pack: asset.data!.pack.id }, null, signal),
    enabled: kind === 'model' && !!asset.data?.rigId,
  });
  const previewRigs = useAnimationRigs(asset.data, rigId);
  const idle = useMemo(
    () => (resources.length ? undefined : idleClip(asset.data?.rigId, animations.data?.assets)),
    [asset.data?.rigId, animations.data?.assets, resources],
  );
  const clips = useMemo(
    () => (asset.data?.clips ?? []).map((clip) => ({ ...clip, thumb: catalogueMediaUrl(clip.thumb) })),
    [asset.data?.clips],
  );
  if (asset.isPending) return <p>Loading…</p>;
  if (!asset.data) return <p role="alert">Could not load the asset.</p>;
  const item = asset.data;
  const source = catalogueMediaUrl(item.previews.source);
  const big = (item.original?.bytes ?? 0) > AUTO_LOAD_BYTES;
  const tile = catalogueMediaUrl(item.tile);
  // A plain picture is its own preview; a big one, or a file the browser cannot draw, shows as its tile.
  const drawn = source && !big && pictureFormats.has(item.original?.format ?? '') ? source : undefined;
  const image = catalogueMediaUrl(item.previews.sheet) ?? previewUrl(item) ?? drawn ?? tile;
  const availableAudio = (alternatives.data?.assets ?? []).filter((entry) => audioSource(entry));
  const firstAudio = audioKind === kind && !collectionPack ? (audioSource(item) ? item : undefined) : availableAudio[0];
  const requestedAudio =
    audioChoice?.assetId === assetId && audioChoice.kind === audioKind ? audioChoice.selected : undefined;
  const alternative =
    availableAudio.find((entry) => entry.id === requestedAudio && entry.id !== firstAudio?.id) ??
    availableAudio.find((entry) => entry.id !== firstAudio?.id);
  const track = (entry: Asset) => ({
    url: audioSource(entry)!,
    title: entry.title,
    pack: entry.pack.title,
    duration: entry.durationSeconds,
    peaks: entry.waveform?.peaks,
    ...(entry === item && {
      peaks,
      // The size is the original's; a clip or loop of it is short.
      bytes: entry.previews.loop || entry.previews.clip ? undefined : item.original?.bytes,
    }),
  });
  const sheet = item.sprite?.sheet;
  const screenshots = [
    ...new Set(
      [item.previews.specimen, item.previews.diorama, item.previews.thumb].flatMap((path) => {
        const url = catalogueMediaUrl(path);
        return url ? [url] : [];
      }),
    ),
  ];
  const [animation] = playableAnimations(item.sprite);
  let player = image ? (
    <AssetPicture src={image} fallback={tile} title={item.title} pixel={asBrowserItem(item).imageMode === 'pixel'} />
  ) : (
    <p>Preview unavailable</p>
  );
  // Only rendered video packs carry a portrait clip; most collection clips are OGG audio samples, not video.
  const phoneClip = item.cardType === 'collection' ? catalogueMediaUrl(item.previews.phone) : undefined;
  const collectionClip = phoneClip ? catalogueMediaUrl(item.previews.clip) : undefined;
  if (phoneClip && collectionClip)
    player = (
      <video
        controls
        playsInline
        preload="metadata"
        poster={catalogueMediaUrl(item.previews.thumb) ?? image}
        aria-label={`${item.title} preview`}
      >
        <source src={phoneClip} media="(orientation: portrait)" type="video/mp4" />
        <source src={collectionClip} type="video/mp4" />
      </video>
    );
  else if (kind === 'animation' && source && clips.length)
    player = (
      <AnimationPreview
        key={item.id}
        source={source}
        clips={clips}
        resources={resources}
        {...previewRigs}
        mannequin={item.mannequin}
        poseThumbnails
        onCompareChange={(enabled) => setCompareAsset(enabled ? assetId : undefined)}
      />
    );
  else if (kind === 'model' && source)
    player = (
      <ModelPreview
        source={source}
        camera={camera === 'iso' || camera === 'topdown' || camera === 'follow' ? camera : undefined}
        title={item.title}
        resources={resources}
        idle={idle}
        poster={previewUrl(item) ?? tile}
        format={item.original?.format}
        bytes={item.original?.bytes}
        related={[item, ...(models.data?.assets ?? []).filter((entry) => entry.id !== item.id)].map((entry) => ({
          id: entry.id,
          title: entry.title,
          image: previewUrl(entry),
          selected: entry.id === item.id,
        }))}
        onSelect={(id) =>
          onSelectAsset
            ? onSelectAsset(id)
            : navigate(`/all/catalogue/asset/${encodeURIComponent(id)}${location.search}`, {
                // Keep Back one step from the original catalogue level across related previews.
                replace: fromCatalogue,
                state: location.state,
              })
        }
      />
    );
  else if (kind === 'map' && (source || image))
    player = (
      <MapPreview
        source={(big ? (tile ?? image ?? source) : (source ?? image))!}
        original={big ? source : undefined}
        title={item.title}
        pack={item.pack.title}
        license={assetLicence(item) === 'Reference' ? 'Reference' : undefined}
      />
    );
  else if (audioKinds.has(kind))
    player = (
      <>
        {!firstAudio && (audioKind === kind || !alternatives.isFetching) && <p>Preview unavailable</p>}
        <AudioPreview
          tracks={firstAudio ? (alternative ? [track(firstAudio), track(alternative)] : [track(firstAudio)]) : []}
          kind={audioKind as 'music' | 'sfx' | 'voice'}
          onKindChange={(next) => setAudioChoice({ assetId, kind: next })}
          candidates={firstAudio ? availableAudio.map(track) : []}
          onChoose={(chosen) => {
            const selected = availableAudio.find((entry) => audioSource(entry) === chosen.url);
            if (selected)
              setAudioChoice({ assetId, kind: audioKind as 'music' | 'sfx' | 'voice', selected: selected.id });
          }}
          autoPlay={!!requestedAudio}
        />
      </>
    );
  else if (
    ['sprite', 'sheet', 'tile', 'effect'].includes(kind) &&
    catalogueMediaUrl(item.previews.sheet) &&
    sheet &&
    animation &&
    sheet.frame_w > 0 &&
    sheet.frame_h > 0 &&
    sheet.cols > 0 &&
    sheet.rows > 0
  )
    player = (
      <SheetPreview
        source={catalogueMediaUrl(item.previews.sheet)!}
        title={item.title}
        columns={sheet.cols}
        rows={sheet.rows}
        frames={animation.frames.length}
        frameIndices={animation.frames}
        fps={animation.fps!}
        frameAspect={sheet.frame_w / sheet.frame_h}
        frameWidth={sheet.frame_w}
        frameHeight={sheet.frame_h}
        spacing={sheet.spacing_px}
        margin={sheet.margin_px}
        screenshots={screenshots}
      />
    );
  return (
    <CatalogueDetail
      title={
        comparing
          ? 'Compare'
          : audioKinds.has(kind)
            ? ({ music: 'Music', sfx: 'SFX', voice: 'Voices' } as const)[audioKind as 'music' | 'sfx' | 'voice']
            : item.title
      }
      subtitle={kind === 'map' || comparing || audioKinds.has(kind) ? undefined : item.pack.title}
      overlay={kind === 'map'}
      onFlag={() => setFlagging(assetId)}
      onBack={
        onBack ??
        (() =>
          fromCatalogue ? navigate(-1) : navigate(`/all/catalogue${rigId ? `?rig=${encodeURIComponent(rigId)}` : ''}`))
      }
    >
      {player}
      {game && <UsedIn places={item.usedIn.filter((place) => place.game === game)} />}
      {flagging === assetId && (
        <FlagForGame asset={{ ...asBrowserItem(item), image: tile ?? image }} onClose={() => setFlagging(undefined)} />
      )}
    </CatalogueDetail>
  );
}
