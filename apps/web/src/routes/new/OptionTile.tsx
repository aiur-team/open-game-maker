import { Icon } from '../../components/Icon';
import { GlassOption } from '../../components/glass';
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
  glossy = false,
  pressed,
  limitFeedback = 0,
  onToggle,
}: {
  id: string;
  label: string;
  atLimit?: boolean;
  tall?: boolean;
  disabled?: boolean;
  glossy?: boolean;
  pressed: boolean;
  limitFeedback?: number;
  onToggle(): void;
}) {
  const icon = ICON_ALIASES[id] ?? id;
  return (
    <GlassOption
      className={`new-glass-option${pressed && limitFeedback ? ' new-limit-shake' : ''}`}
      label={label}
      icon={<Icon name={Object.hasOwn(ICONS, `ng-${id}`) ? `ng-${id}` : icon} />}
      selected={pressed}
      accent="info"
      material="catalogue"
      catalogueSize={tall ? 'tall' : undefined}
      aria-disabled={atLimit || undefined}
      glossy={glossy}
      disabled={disabled}
      data-limit-feedback={pressed && limitFeedback ? limitFeedback % 2 : undefined}
      onClick={onToggle}
    />
  );
}
