import { Icon } from '../../components/Icon';
import { GlassOption } from '../../components/glass';
import type { PickerFamily } from './catalog';
import type { Option } from './options';
import { SuggestedBadge } from './SuggestedBadge';

const FAMILY_ICONS: Record<string, string> = {
  'chunky-low-poly': 'lowpoly',
  'pixel-art': 'bit16',
  'flat-cartoon': 'cartoon',
  'isometric-2d': 'iso',
  sketch: 'edit',
};

export function FamilyStep({
  families,
  suggestedBy,
  onOpen,
}: {
  families: PickerFamily[];
  suggestedBy?: Option;
  onOpen(id: string): void;
}) {
  return families.map((family) => (
    <GlassOption
      className="new-glass-option"
      data-style-family={family.id}
      label={family.label}
      icon={<Icon name={FAMILY_ICONS[family.id] ?? 'other'} />}
      selected={false}
      accent="info"
      material="catalogue"
      badge={suggestedBy && family.suggested ? <SuggestedBadge genre={suggestedBy} /> : null}
      onClick={() => onOpen(family.id)}
      key={family.id}
    />
  ));
}
