import type { Membership } from '@ogm/contracts';

import { GlassButton, GlassSheet } from '../../components/glass';

type MembersPopoverProps = {
  members: Record<string, Membership>;
  onEnd(): void;
  onKick(userId: string): void;
  owner: boolean;
};

/** The list opens below its line, and on a phone held sideways that is below the menu's edge. */
const show = (list: HTMLElement | null) => list?.scrollIntoView?.({ block: 'nearest' });

export function MembersPopover({ members, onEnd, onKick, owner }: MembersPopoverProps) {
  const ordered = Object.values(members).sort((left, right) => left.playerIndex - right.playerIndex);
  return (
    <GlassSheet ref={show} className="members-popover" role="dialog" aria-label="Room members">
      <ul>
        {ordered.map((member) => (
          <li key={member.userId}>
            <span>{member.name}</span>
            <small>
              Player {member.playerIndex + 1} · {member.connected ? 'Connected' : 'Disconnected'}
            </small>
            {owner && member.role !== 'owner' ? (
              <GlassButton size="sm" aria-label={`Kick ${member.name}`} onClick={() => onKick(member.userId)}>
                Kick
              </GlassButton>
            ) : null}
          </li>
        ))}
      </ul>
      {owner ? (
        <GlassButton block className="end-room" onClick={onEnd}>
          End room
        </GlassButton>
      ) : null}
    </GlassSheet>
  );
}
