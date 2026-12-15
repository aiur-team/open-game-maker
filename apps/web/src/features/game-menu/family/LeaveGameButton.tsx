import { GlassButton } from '../../../components/glass';
import { Icon } from '../../../components/Icon';

export function LeaveGameButton({ disabled, onClick }: { disabled?: boolean; onClick(): void }) {
  return (
    <GlassButton
      tone="danger"
      size="lg"
      block
      retainDanger
      aria-label="Leave game"
      data-part="leave"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name="exitDoor" size={28} />
    </GlassButton>
  );
}
