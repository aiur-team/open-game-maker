import { CatalogueIcon } from '../CatalogueIcon';

type AudioKind = 'music' | 'sfx' | 'voice';

/** The board's row of sound types above the player. */
export function AudioKinds({ kind, onKindChange }: { kind: AudioKind; onKindChange(kind: AudioKind): void }) {
  return (
    <div className="tabs ogm-audio-tabs" role="group" aria-label="Audio type">
      {(
        [
          ['music', 'Music'],
          ['sfx', 'SFX'],
          ['voice', 'Voices'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          className="gb"
          aria-pressed={kind === value}
          onClick={() => onKindChange(value)}
        >
          <CatalogueIcon name={value} size={18} asDrawn />
          {label}
        </button>
      ))}
    </div>
  );
}
