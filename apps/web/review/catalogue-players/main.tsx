import { createRoot } from 'react-dom/client';
import { cloneElement, isValidElement, useState, type ReactNode } from 'react';
import {
  AnimationPreview,
  AudioPreview,
  CatalogueDetail,
  EditorPicker,
  MapPreview,
  ModelPreview,
  SheetPreview,
  type LicenceKind,
} from '../../src/components/glass';
import '../../src/tokens.css';
import '../../src/glass-tokens.css';
import '../../src/components/glass/glass.css';
import '../../src/features/editor/editor.css';

// Supply real catalogue media URLs through query parameters; this preview never embeds asset files.
const query = new URLSearchParams(location.search);
const kind = query.get('kind');
const source = query.get('source') ?? '';
const second = query.get('second');
const title = query.get('title') ?? 'Preview';
const license = query.get('license') ?? undefined;
const mapLicense = (['CC0', 'Credit', 'In-game', 'NoAI', 'Reference', 'Restricted'] as const).find(
  (value) => value === license,
) as LicenceKind | undefined;
const clip = query.get('clip') ?? '';
const additionalClips = query.getAll('clipItem').flatMap((entry) => {
  const [name, duration, thumb] = entry.split('|');
  const seconds = Number(duration);
  return name && Number.isFinite(seconds) && seconds > 0 ? [{ name, duration_s: seconds, thumb }] : [];
});
const resources = query.getAll('resource').flatMap((entry) => {
  const split = entry.indexOf('=');
  return split > 0 ? [{ path: entry.slice(0, split), url: entry.slice(split + 1) }] : [];
});
const related = query.getAll('related').flatMap((entry) => {
  const [name, image, model] = entry.split('|');
  return name && image && model ? [{ id: model, title: name, image }] : [];
});
function ModelStory() {
  const [selected, setSelected] = useState(source);
  const idleSource = query.get('idleSource');
  const idleClip = query.get('idleClip');
  return (
    <ModelPreview
      source={selected}
      title={title}
      license={license}
      resources={resources}
      idle={idleSource && idleClip ? { source: idleSource, name: idleClip } : undefined}
      related={related.map((item) => ({ ...item, selected: item.id === selected }))}
      onSelect={setSelected}
    />
  );
}
function AudioStory({ onKindChange }: { onKindChange?(kind: 'music' | 'sfx' | 'voice'): void }) {
  const [audioKind, setAudioKind] = useState<'music' | 'sfx' | 'voice'>('music');
  const [selected, setSelected] = useState<string>();
  const first = { url: source, title, pack: query.get('pack') ?? '', license: license ?? '' };
  const others = [
    ...(second ? [{ ...first, url: second, title: query.get('secondTitle') ?? 'B' }] : []),
    ...query.getAll('candidate').flatMap((entry) => {
      const [name, url, duration] = entry.split('|');
      const seconds = Number(duration);
      return name && url
        ? [
            {
              ...first,
              title: name,
              url,
              ...(duration && Number.isFinite(seconds) && seconds >= 0 ? { duration: seconds } : {}),
            },
          ]
        : [];
    }),
  ];
  const candidates = audioKind === 'music' ? others : [];
  const alternative = candidates.find((entry) => entry.url === selected) ?? candidates[0];
  return (
    <AudioPreview
      tracks={audioKind === 'music' ? (alternative ? [first, alternative] : [first]) : []}
      kind={audioKind}
      onKindChange={(next) => {
        setAudioKind(next);
        setSelected(undefined);
        onKindChange?.(next);
      }}
      candidates={candidates}
      onChoose={(entry) => setSelected(entry.url)}
      autoPlay={!!selected}
    />
  );
}
let story = null;
if (kind === 'editor-picker') {
  // Repeat asset=<id>|<title>|<media URL>|<seconds>|<clip>|<thumb URL>|<pack>; current=<id> names the slot's asset.
  const assetKind = query.get('assetKind') === 'animation' ? 'animation' : 'music';
  const assets = query.getAll('asset').flatMap((entry) => {
    const [id, name, url, seconds, clipName, thumb, pack] = entry.split('|');
    return id && name && url
      ? [
          {
            id,
            title: name,
            source: url,
            pack: pack ?? '',
            license: license ?? '',
            duration: Number(seconds) || 0,
            ...(assetKind === 'animation' && clipName ? { clip: clipName } : {}),
            ...(thumb ? { thumb } : {}),
          },
        ]
      : [];
  });
  const currentId = query.get('current') ?? assets[0]?.id ?? '';
  const currentClip = assets.find((asset) => asset.id === currentId)?.clip;
  const picker = (
    <EditorPicker
      title={query.get('slot') ?? 'Scene · music'}
      kind={assetKind}
      assets={assets}
      current={{ id: currentId, ...(currentClip ? { clip: currentClip } : {}) }}
      onAdd={() => {}}
      onUndo={() => {}}
      onSwap={() => {}}
    />
  );
  // sheet=1 places the picker where the editor mounts it (editor.css .editor-asset-picker) over a bg=<image URL>.
  story = query.has('sheet') ? (
    <>
      {query.get('bg') && (
        <img
          src={query.get('bg')!}
          alt=""
          style={{ position: 'fixed', inset: 0, width: '100%', height: '400px', objectFit: 'cover' }}
        />
      )}
      <div className="editor-asset-picker">{picker}</div>
    </>
  ) : (
    picker
  );
}
if (source && kind === 'animation' && clip)
  story = (
    <AnimationPreview
      source={source}
      rigSource={query.get('rig') ?? undefined}
      defaultRigSource={query.get('standIn') ?? undefined}
      mannequin={query.has('mannequin')}
      license={license}
      clips={[
        { name: clip, duration_s: Number(query.get('duration')) || 1, thumb: query.get('thumb') ?? undefined },
        ...additionalClips,
      ]}
      resources={resources}
    />
  );
if (source && kind === 'model') story = <ModelStory />;
if (source && kind === 'map')
  story = <MapPreview source={source} title={title} pack={query.get('pack') ?? ''} license={mapLicense} />;
if (source && kind === 'audio') story = <AudioStory />;
if (source && kind === 'sheet')
  story = (
    <SheetPreview
      source={source}
      title={title}
      columns={Number(query.get('columns')) || 1}
      rows={Number(query.get('rows')) || 1}
      frames={Number(query.get('frames')) || 1}
      fps={Number(query.get('fps')) || 1}
      frameAspect={Number(query.get('aspect')) || 1}
    />
  );
function FrameStory({ children }: { children: ReactNode }) {
  const [action, setAction] = useState('');
  const [comparing, setComparing] = useState(false);
  const [audioKind, setAudioKind] = useState<'music' | 'sfx' | 'voice'>('music');
  const player =
    kind === 'animation' && isValidElement<{ onCompareChange?(value: boolean): void }>(children)
      ? cloneElement(children, { onCompareChange: setComparing })
      : kind === 'audio' && isValidElement<{ onKindChange?(value: 'music' | 'sfx' | 'voice'): void }>(children)
        ? cloneElement(children, { onKindChange: setAudioKind })
        : children;
  return (
    <>
      <CatalogueDetail
        title={
          comparing ? 'Compare' : kind === 'audio' ? { music: 'Music', sfx: 'SFX', voice: 'Voices' }[audioKind] : title
        }
        subtitle={kind === 'map' || kind === 'audio' || comparing ? undefined : (query.get('subtitle') ?? undefined)}
        overlay={kind === 'map'}
        onBack={() => setAction('Back')}
        onFlag={() => setAction('Useful for a game')}
      >
        {player}
      </CatalogueDetail>
      {action && <output aria-live="polite">{action}</output>}
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  query.has('frame') && story ? <FrameStory>{story}</FrameStory> : story,
);
