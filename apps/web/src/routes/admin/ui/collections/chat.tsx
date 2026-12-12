import { GlassAssetChip, GlassChatMessage } from '../../../../components/glass';
import { CHAT_STEP_ENTRY } from '../canvas-catalogue';
import { lib, type Collection } from './shared';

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
      id: 'glass-composer',
      name: 'GlassComposerChrome',
      status: 'preferred',
      rule: 'Wraps the one aiur composer; never build another composer.',
      importLine: lib('GlassComposerChrome'),
      exports: ['GlassComposerChrome'],
      material: 'glass',
    },
    {
      id: 'glass-asset-chip',
      name: 'GlassAssetChip',
      status: 'use',
      rule: 'A removable asset tag in a chat draft. The thumbnail stays local to the composer.',
      importLine: lib('GlassAssetChip'),
      exports: ['GlassAssetChip'],
      material: 'glass',
      demo: () => <GlassAssetChip label="Pine tree" onRemove={() => undefined} />,
    },
  ],
};
