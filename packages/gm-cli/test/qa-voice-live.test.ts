import { expect, it } from 'vitest';
import { finishVoiceLiveCall } from '../src/qa-voice-live.js';

function fixture(failingControl?: string) {
  const actions: string[] = [];
  const locator = (path: string) => ({
    getByRole: (role: string, { name }: { name: string }) => locator(`${path}/${role}[${name}]`),
    locator: (selector: string) => locator(`${path}/${selector}`),
    filter: ({ hasText }: { hasText: string }) => locator(`${path}[${hasText}]`),
    first: () => locator(path),
    last: () => locator(path),
    innerText: async () => (path.includes('assistant') ? 'Yes. I can hear' : 'Hello, can you hear me?'),
    waitFor: async ({ state = 'visible' }: { state?: string } = {}) => {
      actions.push(`${state} ${path}`);
    },
    click: async () => {
      if (path.endsWith(`[${failingControl}]`)) throw new Error(`missing ${failingControl} control`);
      actions.push(`click ${path}`);
    },
  });
  return {
    actions,
    live: locator('live') as unknown as Parameters<typeof finishVoiceLiveCall>[0],
    chat: locator('chat') as unknown as Parameters<typeof finishVoiceLiveCall>[1],
    capture: async () => {
      actions.push('capture live');
    },
  };
}

it('checks the VoiceLive transcript and controls, then verifies the transcript in chat', async () => {
  const { live, chat, capture, actions } = fixture();
  await finishVoiceLiveCall(live, chat, 10, capture);
  expect(actions).toEqual([
    'visible live/log[Live voice transcript]/[data-speaker="user"] > span:not(.voice-live-speaker)',
    'visible live/log[Live voice transcript]/[data-speaker="user"] ~ [data-speaker="assistant"] > span:not(.voice-live-speaker, :has(.ogm-voice-interim))',
    'capture live',
    'click live/button[Mute]',
    'click live/button[Unmute]',
    'click live/button[Back to chat]',
    'hidden live',
    'click chat/button[Show live voice]',
    'click live/button[End]',
    'hidden live',
    'visible chat/.build-chat-row.text:is(.creator, .me):visible[Hello, can you hear]',
    'visible chat/.build-chat-row.text:is(.agent, .a):visible[Yes.]',
  ]);
});

it('fails the scripted check if the full-screen end control is unavailable', async () => {
  const { live, chat, capture } = fixture('End');
  await expect(finishVoiceLiveCall(live, chat, 10, capture)).rejects.toThrow('missing End control');
});
