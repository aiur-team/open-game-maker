import { useState } from 'react';
import {
  GlassAssetChip,
  GlassButton,
  GlassChatMessage,
  GlassChatSheet,
  GlassComposerCost,
  GlassStatus,
} from '../../../../components/glass';
import { CHAT_STEP_ENTRY } from '../canvas-catalogue';
import { VOICE_LIVE_ENTRY } from '../voice-catalogue';
import { lib, type Collection } from './shared';

function ChatSheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open chat sheet</GlassButton>
      {open && (
        <GlassChatSheet
          title="Warmer torches"
          meta={<GlassStatus tone="work">Working</GlassStatus>}
          onClose={() => setOpen(false)}
        >
          <div className="ui-demo-chat chat-thread">
            <GlassChatMessage tone="self">Make the torches warmer.</GlassChatMessage>
            <GlassChatMessage tone="agent">The new look is ready.</GlassChatMessage>
          </div>
        </GlassChatSheet>
      )}
    </>
  );
}

export const CHAT_COLLECTION: Collection = {
  id: 'chat',
  title: 'Chat: flat content, glass chrome',
  rule: 'Message bubbles are flat solid fills (mine blue, theirs grey); the composer and floating buttons around them are glass.',
  entries: [
    {
      id: 'glass-chat-message',
      name: 'GlassChatMessage',
      status: 'preferred',
      rule: 'Every chat message. Flat: no rim, gloss or blur. `failed` outlines one that did not send.',
      importLine: lib('GlassChatMessage'),
      exports: ['GlassChatMessage'],
      material: 'flat',
      demo: () => (
        <div className="ui-demo-chat">
          <GlassChatMessage tone="agent">Spikes now guard the doors.</GlassChatMessage>
          <GlassChatMessage tone="self">Make them glow a bit</GlassChatMessage>
          <GlassChatMessage tone="system">Build started</GlassChatMessage>
          <GlassChatMessage tone="self" failed>
            Add a second door
          </GlassChatMessage>
        </div>
      ),
    },
    CHAT_STEP_ENTRY,
    {
      id: 'glass-chat-sheet',
      name: 'GlassChatSheet',
      status: 'preferred',
      rule: 'Use the AgentChat bottom sheet above the current screen, with pinned heading, optional status and activity, and the shared Conversation composer.',
      importLine: lib('GlassChatSheet'),
      exports: ['GlassChatSheet'],
      material: 'glass',
      demo: () => <ChatSheetDemo />,
    },
    {
      id: 'glass-composer',
      name: 'GlassComposerChrome',
      status: 'preferred',
      rule: 'App conversations use AiurComposer. Tap the mic to dictate, then select Talk live for two-way voice. Send appears when a draft or file is ready.',
      importLine: lib('GlassComposerChrome'),
      exports: ['GlassComposerChrome'],
      material: 'glass',
    },
    VOICE_LIVE_ENTRY,
    {
      id: 'glass-composer-cost',
      name: 'GlassComposerCost',
      status: 'use',
      rule: 'Show the estimate at the top right of an edit chat card and highlight the remaining allowance when it is too low.',
      importLine: lib('GlassComposerCost'),
      exports: ['GlassComposerCost'],
      material: 'flat',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassComposerCost quote={{ cost: '2–4%' }} />
          <GlassComposerCost quote={{ cost: '12%', left: '8%' }} />
        </div>
      ),
    },
    {
      id: 'glass-asset-chip',
      name: 'GlassAssetChip',
      status: 'use',
      rule: 'A removable asset tag in a chat draft, with its thumb and note when reviewed. The thumbnail stays local to the composer.',
      importLine: lib('GlassAssetChip'),
      exports: ['GlassAssetChip'],
      material: 'glass',
      demo: () => (
        <>
          <GlassAssetChip label="Pine tree" onRemove={() => undefined} />
          <GlassAssetChip label="Oak" review="want" onRemove={() => undefined} />
          <GlassAssetChip label="Birch" review="avoid" note="Too pale" onRemove={() => undefined} />
        </>
      ),
    },
  ],
};
