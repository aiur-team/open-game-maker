import { useState } from 'react';

import type { ChangedThings, OfferedThingStep } from '@ogm/contracts/browser';

import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import type { GameConversationTurn } from './game-conversation-turns';
import type { settingsChanges } from './settings-change';

/** "Imp: ■", "Imp health → 8", "Removed 3: Imp", with what stayed as it was. */
export function thingLine({ label }: OfferedThingStep, { did, ids, field, to, kept = [] }: ChangedThings) {
  const stayed = kept.length
    ? `, ${kept.length} kept (${did === 'remove' ? 'locked' : `no ${field ?? 'such value'}`})`
    : '';
  if (did === 'remove') return { words: `Removed ${ids.length === 1 ? label : `${ids.length}: ${label}`}${stayed}` };
  if (did === 'copy') return { words: `Copied ${label}` };
  if (did === 'look') return { words: `${label}: `, colour: typeof to === 'string' ? to : undefined, stayed };
  return { words: `${label} ${field}${to === undefined ? ' changed' : ` → ${String(to)}`}${stayed}` };
}

/** What a step for placed things did, with the top bar's Undo while it is the last step (#4482). */
export function ThingDid({
  turn,
  changes,
}: {
  turn: GameConversationTurn;
  changes: ReturnType<typeof settingsChanges>;
}) {
  const [undone, setUndone] = useState(false);
  const step = turn.change![0] as OfferedThingStep;
  const did = turn.changed?.[0];
  if (!did || !('did' in did))
    return (
      <div className="build-chat-did">
        <GlassChatMessage tone="system">Not changed yet</GlassChatMessage>
      </div>
    );
  const { words, colour, stayed } = thingLine(step, did);
  return (
    <div className="build-chat-did">
      <GlassChatStep state="done">
        <span>
          {undone ? (
            'Undone'
          ) : (
            <>
              {words}
              {colour ? (
                <span
                  className="build-chat-swatch"
                  role="img"
                  aria-label={colour}
                  style={{ backgroundColor: colour }}
                />
              ) : (
                did.did === 'look' && 'its own colour'
              )}
              {stayed}
            </>
          )}
        </span>
      </GlassChatStep>
      {!undone && changes.canUndoThings(turn) && (
        <GlassButton size="sm" onClick={() => void changes.undo(turn).then(() => setUndone(true))}>
          Undo
        </GlassButton>
      )}
    </div>
  );
}
