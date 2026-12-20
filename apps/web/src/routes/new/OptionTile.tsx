import { GlassBoardOption } from '../../components/glass';
import { ICONS } from '../../icons';

const ICON_ALIASES: Record<string, string> = {
  rpg: 'edit',
  space: 'spaceW',
  single: 'solo',
  multi: 'party',
  fixed: 'strategy',
  follow: 'racing',
  fps: 'shooter',
  orbit: 'spaceW',
  side: 'platformer',
  topdown: 'strategy',
  fantasy: 'castle',
  'sci-fi': 'spaceW',
  modern: 'city',
  western: 'desert',
  pirate: 'ocean',
  horror: 'haunted',
};

export function OptionTile({
  id,
  label,
  atLimit = false,
  tall = false,
  disabled = false,
  pressed,
  limitFeedback = 0,
  onToggle,
}: {
  id: string;
  label: string;
  atLimit?: boolean;
  tall?: boolean;
  disabled?: boolean;
  pressed: boolean;
  limitFeedback?: number;
  onToggle(): void;
}) {
  const icon = Object.hasOwn(ICONS, `ng-${id}`) ? `ng-${id}` : (ICON_ALIASES[id] ?? id);
  return (
    <GlassBoardOption
      className={pressed && limitFeedback ? 'new-limit-shake' : undefined}
      label={label}
      icon={icon}
      selected={pressed}
      tall={tall}
      aria-disabled={atLimit || undefined}
      disabled={disabled}
      data-limit-feedback={pressed && limitFeedback ? limitFeedback % 2 : undefined}
      onClick={onToggle}
    />
  );
}
