import type { ReactNode } from 'react';

import {
  CatalogueIcon,
  GlassBoardButton,
  GlassEditorAlbum,
  GlassEditorTrack,
  type AssetBrowserItem,
} from '../../../../components/glass';
import { glassActivation } from '../../../../components/glass/activation';
import { TrackWaveform, trackTime, type TrackPlayback } from '../../../../components/glass/asset-browser/track-player';
import { GlassControlReset } from '../../../../components/glass/GlassForms';
import { Icon } from '../../../../components/Icon';
import { catalogueWaveform } from '../../../../routes/catalogue/api';
import { isPool, soundKind } from '../../asset-slots';
import type { ControlContext } from '../../Inspector';
import { EditorIcon } from '../../shell';
import './sound.css';

/** A track in a slot. Two slots may play the same one, so its `id` here is the row's own. */
export type SoundRow = AssetBrowserItem & { asset: string };

type Player = { playback?: TrackPlayback; toggle(row: AssetBrowserItem): void };

/** The row goes away with its button, so a keyboard or a controller goes on to the next row, or up to the card's +. */
function leaveRow(button: HTMLButtonElement) {
  const row = button.parentElement;
  if (document.activeElement !== button) return;
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  next?.querySelector<HTMLElement>(':scope > button:last-child')?.focus();
}

/** One place of the game that plays music or an effect: a pool's list of tracks, or the one track of a single slot. */
export function SoundCard({
  slot: { control },
  rows,
  player,
  disabled,
  onReset,
  onAdd,
  onRemove,
}: {
  slot: ControlContext;
  rows: readonly SoundRow[];
  player: Player;
  /** Nothing can change now. The tracks still play, and the buttons keep the focus. */
  disabled: boolean;
  /** Puts the tracks back that the game ships, when this slot has others. */
  onReset?(): void;
  onAdd(opener: HTMLButtonElement): void;
  onRemove(asset: string): void;
}) {
  const place = [control.group, control.help].filter(Boolean).join(' · ');
  const one = soundKind(control) === 'sfx' ? 'One sound' : 'One track';
  const button = { className: 'gb round', 'aria-disabled': disabled || undefined };
  return (
    <GlassEditorAlbum
      label={control.label}
      note={place || (isPool(control) ? undefined : one)}
      count={rows.length}
      action={
        <>
          {onReset ? (
            <GlassControlReset label={`Reset ${control.label}`} onReset={onReset} disabled={disabled} />
          ) : null}
          <GlassBoardButton
            {...button}
            aria-label="Add from the catalogue"
            onClick={glassActivation(disabled, (event) => onAdd(event.currentTarget))}
          >
            <EditorIcon name="plus" size={18} stroke={2.4} />
          </GlassBoardButton>
        </>
      }
    >
      {rows.map((row) => (
        <Track key={row.id} row={row} player={player}>
          <GlassBoardButton
            {...button}
            aria-label={`Remove ${row.name}`}
            onClick={glassActivation(disabled, (event) => {
              leaveRow(event.currentTarget);
              onRemove(row.asset);
            })}
          >
            <EditorIcon name="minus" size={18} stroke={2.4} />
          </GlassBoardButton>
        </Track>
      ))}
      {rows.length === 0 ? (
        <GlassEditorTrack
          name="Silent"
          dimmed
          art={
            <span className="ab-art">
              <span className="pp">
                <Icon name="volumeOff" size={20} />
              </span>
            </span>
          }
        />
      ) : null}
    </GlassEditorAlbum>
  );
}

function Track({ row, player, children }: { row: SoundRow; player: Player; children: ReactNode }) {
  const playback = player.playback?.id === row.id ? player.playback : undefined;
  const playing = playback?.playing === true;
  const cover = row.image ? <img src={row.image} alt="" loading="lazy" /> : null;
  return (
    <GlassEditorTrack
      name={row.name}
      current={playing}
      art={
        row.audio?.src ? (
          <GlassBoardButton
            className="ab-art"
            aria-label={`${playing ? 'Pause' : 'Play'} ${row.name}`}
            aria-pressed={playing}
            onClick={() => player.toggle(row)}
          >
            {cover}
            <span className="pp">
              {playing ? <CatalogueIcon name="pause" size={20} /> : <EditorIcon name="play" size={20} />}
            </span>
          </GlassBoardButton>
        ) : (
          <span className="ab-art">
            {cover ?? (
              <span className="pp">
                <EditorIcon name="music-note" size={20} />
              </span>
            )}
          </span>
        )
      }
      action={children}
    >
      <TrackWaveform item={row} playback={playback} loadWaveform={catalogueWaveform} className="ab-twave" />
      <span className="ab-tsub">
        {playback?.failed ? (
          <span role="status">Preview unavailable</span>
        ) : (
          <span>{trackTime(row.audio?.duration, row.kind === 'sfx')}</span>
        )}
      </span>
    </GlassEditorTrack>
  );
}
