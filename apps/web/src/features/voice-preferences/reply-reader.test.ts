import { afterEach, expect, it, vi } from 'vitest';
import { speak } from '@ogm/voice-client';
import type { StreamedChatMessage } from '../build-chat/stream';
import { beginLiveVoice } from './live';
import { createReplyReader } from './reply-reader';
import { saveVoicePreferences } from './settings';
import { setStudioMuted } from '../../lib/sound/mute-state';

vi.mock('@ogm/voice-client', () => ({ speak: vi.fn(() => ({ cancel: vi.fn() })) }));
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.mocked(speak).mockClear();
});

it('reads only new agent text once and cancels when live voice starts', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const reader = createReplyReader(1000);
  const message = {
    id: 'one',
    actor: 'agent',
    kind: 'text',
    text: 'Hello',
    at: new Date(2000).toISOString(),
  } as StreamedChatMessage;
  reader.push({ ...message, id: 'old', at: new Date(500).toISOString() });
  reader.push({ ...message, id: 'creator', actor: 'creator' });
  reader.push(message);
  reader.push(message);
  expect(speak).toHaveBeenCalledTimes(1);
  expect(speak).toHaveBeenCalledWith('Hello', expect.any(Object));
  const handle = vi.mocked(speak).mock.results[0]!.value;
  const release = beginLiveVoice();
  expect(handle.cancel).toHaveBeenCalled();
  reader.push({ ...message, id: 'during-voice' });
  expect(speak).toHaveBeenCalledTimes(1);
  release();
  reader.dispose();
});

it('does not read replies unless the setting is enabled', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const reader = createReplyReader(0);
  reader.push({
    id: 'one',
    actor: 'agent',
    kind: 'text',
    text: 'Hello',
    at: new Date(2000).toISOString(),
  } as StreamedChatMessage);
  expect(speak).not.toHaveBeenCalled();
  reader.dispose();
});

it('does not speak the same message twice when two views receive it', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const first = createReplyReader(0);
  const second = createReplyReader(0);
  const message = {
    id: 'shared-message',
    actor: 'agent',
    kind: 'text',
    text: 'Hello again',
    at: new Date(2000).toISOString(),
  } as StreamedChatMessage;
  first.push(message);
  second.push(message);
  expect(speak).toHaveBeenCalledTimes(1);
  first.dispose();
  second.dispose();
});

it('stops reading when another tab disables read-aloud', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const reader = createReplyReader(0);
  reader.push({
    id: 'cross-tab',
    actor: 'agent',
    kind: 'text',
    text: 'Reading',
    at: new Date(2000).toISOString(),
  } as StreamedChatMessage);
  const handle = vi.mocked(speak).mock.results[0]!.value;
  localStorage.setItem('ogm.voice-preferences', JSON.stringify({ readReplies: false }));
  window.dispatchEvent(new StorageEvent('storage', { key: 'ogm.voice-preferences' }));
  expect(handle.cancel).toHaveBeenCalled();
  reader.dispose();
});

it('continues another reader after the current reader is disposed', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const first = createReplyReader(0);
  const second = createReplyReader(0);
  const message = { actor: 'agent', kind: 'text', at: new Date(2000).toISOString() } as StreamedChatMessage;
  first.push({ ...message, id: 'owner-a', text: 'First' });
  second.push({ ...message, id: 'owner-b', text: 'Second' });
  expect(speak).toHaveBeenCalledTimes(1);
  const firstHandle = vi.mocked(speak).mock.results[0]!.value;
  first.dispose();
  expect(firstHandle.cancel).toHaveBeenCalled();
  await Promise.resolve();
  expect(speak).toHaveBeenCalledTimes(2);
  expect(speak).toHaveBeenLastCalledWith('Second', expect.any(Object));
  second.dispose();
});

it('does not start another queued reply while live voice stops all readers', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const first = createReplyReader(0);
  const second = createReplyReader(0);
  const message = { actor: 'agent', kind: 'text', at: new Date(2000).toISOString() } as StreamedChatMessage;
  first.push({ ...message, id: 'stop-a', text: 'First' });
  second.push({ ...message, id: 'stop-b', text: 'Second' });
  const release = beginLiveVoice();
  await Promise.resolve();
  expect(speak).toHaveBeenCalledTimes(1);
  release();
  first.dispose();
  second.dispose();
});

it('does not interrupt the active reader when a queued reader closes', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const first = createReplyReader(0);
  const second = createReplyReader(0);
  const message = { actor: 'agent', kind: 'text', at: new Date(2000).toISOString() } as StreamedChatMessage;
  first.push({ ...message, id: 'active-owner', text: 'First' });
  second.push({ ...message, id: 'queued-owner', text: 'Second' });
  const firstHandle = vi.mocked(speak).mock.results[0]!.value;
  second.dispose();
  expect(firstHandle.cancel).not.toHaveBeenCalled();
  first.dispose();
  expect(speak).toHaveBeenCalledTimes(1);
});

it('cancels narration and suppresses new replies when studio sound is muted', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  const reader = createReplyReader(0);
  const message = { actor: 'agent', kind: 'text', at: new Date(2000).toISOString() } as StreamedChatMessage;
  reader.push({ ...message, id: 'mute-a', text: 'First' });
  const handle = vi.mocked(speak).mock.results[0]!.value;
  window.dispatchEvent(new CustomEvent('ogm:studio-muted', { detail: true }));
  expect(handle.cancel).toHaveBeenCalled();
  reader.push({ ...message, id: 'mute-b', text: 'Second' });
  expect(speak).toHaveBeenCalledTimes(1);
  reader.dispose();
});

it('honours the in-memory studio mute for a reader opened without storage', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  setStudioMuted(true);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('storage unavailable');
  });
  const reader = createReplyReader(0);
  reader.push({ id: 'private-mode', actor: 'agent', kind: 'text', text: 'Silent', at: new Date(2000).toISOString() });
  expect(speak).not.toHaveBeenCalled();
  reader.dispose();
  setStudioMuted(false);
});

it('honours a studio mute from another tab before a reader opens', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  saveVoicePreferences({ readReplies: true });
  window.dispatchEvent(new StorageEvent('storage', { key: 'ogm.sound', newValue: 'off' }));
  const reader = createReplyReader(0);
  reader.push({ id: 'other-tab-mute', actor: 'agent', kind: 'text', text: 'Silent', at: new Date(2000).toISOString() });
  expect(speak).not.toHaveBeenCalled();
  reader.dispose();
  setStudioMuted(false);
});
