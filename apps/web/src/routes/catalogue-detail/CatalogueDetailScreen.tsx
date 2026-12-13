import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  AnimationPreview,
  AudioPreview,
  CatalogueDetail,
  MapPreview,
  ModelPreview,
  SheetPreview,
} from '../../components/glass';
import { assetLicence } from '../catalogue/CatalogueScreen';
import {
  audioSource,
  catalogueAsset,
  catalogueMediaUrl,
  cataloguePage,
  previewUrl,
  type Asset,
} from '../catalogue/api';
import { gameRigSource } from './game-rig';
import { FlagForGame } from './FlagForGame';

const audioKinds = new Set(['music', 'sfx', 'voice']);
const emptyFilters = { q: '', kind: '', style: '', pack: '', license: '', rights: '' };

export function CatalogueDetailScreen({
  assetIdOverride,
  onBack,
  onSelectAsset,
}: {
  assetIdOverride?: string;
  onBack?: () => void;
  onSelectAsset?: (id: string) => void;
} = {}) {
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
  const alternatives = useQuery({
    queryKey: ['catalogue-audio-alternatives', audioKind],
    queryFn: ({ signal }) => cataloguePage({ ...emptyFilters, kind: audioKind }, null, signal),
    enabled: audioKinds.has(kind),
  });
  const models = useQuery({
    queryKey: ['catalogue-related-models', asset.data?.pack.id],
    queryFn: ({ signal }) => cataloguePage({ ...emptyFilters, kind: 'model', pack: asset.data!.pack.id }, null, signal),
    enabled: (kind === 'model' || (kind === 'animation' && !!asset.data?.targetRigId)) && !!asset.data,
  });
  const animations = useQuery({
    queryKey: ['catalogue-related-animations', asset.data?.pack.id],
    queryFn: ({ signal }) =>
      cataloguePage({ ...emptyFilters, kind: 'animation', pack: asset.data!.pack.id }, null, signal),
    enabled: kind === 'model' && !!asset.data?.rigId,
  });
  const gameRig = useQuery({
    queryKey: ['catalogue-asset', rigId],
    queryFn: ({ signal }) => catalogueAsset(rigId, signal),
    enabled: kind === 'animation' && !!rigId,
  });
  const idle = useMemo(() => {
    if (!asset.data?.rigId || resources.length) return undefined;
    for (const entry of animations.data?.assets ?? []) {
      if (entry.targetRigId !== asset.data.rigId) continue;
      const source = catalogueMediaUrl(entry.previews.source);
      const clip = entry.clips?.find((candidate) => candidate.canonical === 'idle');
      if (source && clip) return { source, name: clip.name };
    }
    return undefined;
  }, [asset.data?.rigId, animations.data?.assets, resources]);
  if (asset.isPending) return <p>Loading…</p>;
  if (!asset.data) return <p role="alert">Could not load the asset.</p>;
  const item = asset.data;
  const license = assetLicence(item);
  const source = catalogueMediaUrl(item.previews.source);
  const image = catalogueMediaUrl(item.previews.sheet) ?? previewUrl(item);
  const availableAudio = (alternatives.data?.assets ?? []).filter((entry) => audioSource(entry));
  const firstAudio = audioKind === kind ? (audioSource(item) ? item : undefined) : availableAudio[0];
  const requestedAudio =
    audioChoice?.assetId === assetId && audioChoice.kind === audioKind ? audioChoice.selected : undefined;
  const alternative =
    availableAudio.find((entry) => entry.id === requestedAudio && entry.id !== firstAudio?.id) ??
    availableAudio.find((entry) => entry.id !== firstAudio?.id);
  const track = (entry: Asset) => ({
    url: audioSource(entry)!,
    title: entry.title,
    pack: entry.pack.title,
    license: assetLicence(entry),
    duration: entry.durationSeconds,
  });
  const clips = (item.clips ?? []).map((clip) => ({ ...clip, thumb: catalogueMediaUrl(clip.thumb) }));
  const rig = gameRig.data;
  const rigSource = gameRigSource(rig);
  const standIn =
    kind === 'animation' && item.targetRigId
      ? (models.data?.assets ?? []).find((entry) => entry.rigId === item.targetRigId && gameRigSource(entry))
      : undefined;
  const sheet = item.sprite?.sheet;
  const screenshots = [
    ...new Set(
      [item.previews.specimen, item.previews.diorama, item.previews.thumb].flatMap((path) => {
        const url = catalogueMediaUrl(path);
        return url ? [url] : [];
      }),
    ),
  ];
  const animation = item.sprite?.animations.find(
    (entry) =>
      entry.fps &&
      entry.fps > 0 &&
      entry.frames.length > 0 &&
      entry.frames.every(
        (frame) => Number.isInteger(frame) && frame >= 0 && frame < (sheet?.cols ?? 0) * (sheet?.rows ?? 0),
      ),
  );
  let player = image ? <img src={image} alt={item.title} /> : <p>Preview unavailable</p>;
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
        license={license}
        resources={resources}
        rigSource={rigSource}
        defaultRigSource={gameRigSource(standIn)}
        mannequin={item.mannequin}
        onCompareChange={(enabled) => setCompareAsset(enabled ? assetId : undefined)}
        rigThumbnail={rig ? previewUrl(rig) : undefined}
      />
    );
  else if (kind === 'model' && source)
    player = (
      <ModelPreview
        source={source}
        camera={camera === 'iso' || camera === 'topdown' || camera === 'follow' ? camera : undefined}
        title={item.title}
        license={license}
        resources={resources}
        idle={idle}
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
    player = <MapPreview source={(source ?? image)!} title={item.title} pack={item.pack.title} license={license} />;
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
      {flagging === assetId && (
        <FlagForGame
          asset={{ id: item.id, title: item.title, pack: item.pack.title }}
          image={previewUrl(item)}
          onClose={() => setFlagging(undefined)}
        />
      )}
    </CatalogueDetail>
  );
}
