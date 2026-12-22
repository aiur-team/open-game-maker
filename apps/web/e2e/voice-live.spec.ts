import { expect, test, type Page } from '@playwright/test';

import { installEditVoiceFixture } from './support/edit-voice-fixture';
import { artifactShot } from './support/artifact-shot';
import { bubbleMargins } from './support/bubble-margins';
import { job, message } from './support/build-chat-fixtures';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => !isMobile, 'Exercises the Edit chat on the phone project');

test('VoiceLive streams from the Edit composer and preserves the call and transcript when returning to chat', async ({
  page,
}) => {
  const session = await installEditVoiceFixture(page);
  const { composer, voice, send } = session;
  const chatSheet = page.locator('.edit-workspace-chat');
  const transcript = voice.getByRole('log', { name: 'Live voice transcript' });
  const conversation = page.getByRole('log', { name: 'Live voice conversation' });
  await session.start();

  expect(session.tokens).toContainEqual({ target: session.starts[0]?.target });
  expect(session.starts[0]?.target).toMatchObject({ kind: 'edit', game_id: 'game', creator_id: 'u1' });
  expect(new URL(session.starts[0]!.url).searchParams.get('token')).toBe('voice-token');
  await expect.poll(() => session.audioFrames).toBeGreaterThan(0);
  await expect(page.locator('.game-stage')).toBeVisible();
  await expect(chatSheet).toBeHidden();
  expect(await voice.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
  const blur = await page.locator('.ogm-voice-scrim').evaluate((scrim) => {
    return getComputedStyle(scrim, '::before').backdropFilter;
  });
  expect(blur).toContain('blur(26px)');
  await expect(voice.getByRole('img', { name: 'Listening' })).toBeVisible();

  send({ type: 'transcript', kind: 'partial', text: 'Add a ladder' });
  await expect(transcript.getByText('Add a ladder', { exact: true })).toBeVisible();
  send({ type: 'transcript', kind: 'final', text: 'Add a ladder to the tower.' });
  await expect(transcript.getByText('Add a ladder', { exact: true })).toHaveCount(0);
  await expect(transcript.getByText('Add a ladder to the tower.', { exact: true })).toBeVisible();

  send({ type: 'agent_text', turn_id: 'builder-1', text: 'I can add', final: false });
  await expect(transcript.getByText('I can add', { exact: true })).toBeVisible();
  send({ type: 'agent_text', turn_id: 'builder-1', text: ' a ladder', final: false });
  await expect(transcript.getByText('I can add a ladder', { exact: true })).toBeVisible();
  send({ type: 'agent_text', turn_id: 'builder-1', text: 'I can add a ladder by the door.', final: true });
  await expect(transcript.getByText('I can add a ladder by the door.', { exact: true })).toBeVisible();

  await voice.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(voice.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  await expect.poll(session.readMicrophone).toEqual([{ enabled: false, readyState: 'live' }]);

  await voice.getByRole('button', { name: 'Back to chat' }).click();
  await expect(voice).toBeHidden();
  await expect(chatSheet).toBeVisible();
  const showVoice = page.getByRole('button', { name: 'Show live voice' });
  await expect(showVoice).toBeFocused();
  await expect(composer).toHaveAttribute('data-voice-live', '');
  expect(session.ends).toBe(0);
  send({ type: 'agent_text', turn_id: 'builder-2', text: 'It will reach the platform.', final: true });
  await expect(conversation.getByText('It will reach the platform.')).toBeVisible();

  await showVoice.click();
  await expect(voice).toBeVisible();
  expect(session.starts).toHaveLength(1);
  await expect(transcript.getByText('It will reach the platform.')).toBeVisible();
  await voice.getByRole('button', { name: 'Unmute', exact: true }).click();
  await expect.poll(session.readMicrophone).toEqual([{ enabled: true, readyState: 'live' }]);

  await voice.getByRole('button', { name: 'End', exact: true }).click();
  await expect(voice).toBeHidden();
  await expect.poll(() => session.ends).toBe(1);
  await expect.poll(session.readMicrophone).toEqual([{ enabled: true, readyState: 'ended' }]);
  await expect(composer).not.toHaveAttribute('data-voice-live');
  await expect(conversation.getByText('Add a ladder to the tower.')).toBeVisible();
  await expect(conversation.getByText('I can add a ladder by the door.')).toBeVisible();
  await expect(conversation.getByText('It will reach the platform.')).toBeVisible();
});

test('VoiceLive returns to the conversation when the voice service ends the call', async ({ page }) => {
  const session = await installEditVoiceFixture(page);
  await session.start();
  session.send({ type: 'transcript', kind: 'final', text: 'Save that crossing.' });
  await expect(session.voice.getByText('Save that crossing.')).toBeVisible();

  session.send({ type: 'ended', reason: 'transport_lost' });
  await expect(session.voice).toBeHidden();
  await expect(session.composer).not.toHaveAttribute('data-voice-live');
  await expect.poll(session.readMicrophone).toEqual([{ enabled: true, readyState: 'ended' }]);
  await expect(page.locator('.edit-workspace-chat').getByRole('alert')).toHaveText(
    'Live voice disconnected. Try again.',
  );
  await expect(
    page.getByRole('log', { name: 'Live voice conversation' }).getByText('Save that crossing.'),
  ).toBeVisible();
});

// #3793: once a call was over, its lines ran from one side of the chat to the other.
test('the lines of a call keep its side margins once it is over, as typed lines do', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const session = await installEditVoiceFixture(page, installTypedLines);
  await session.start();
  session.send({ type: 'transcript', kind: 'final', text: 'Add a ladder to the tower.' });
  session.send({ type: 'agent_text', turn_id: 'builder-1', text: 'I can add a ladder by the door.', final: true });
  await expect(session.voice.getByText('I can add a ladder by the door.')).toBeVisible();
  const during = { agent: [16], creator: [16] };
  await expect.poll(() => bubbleMargins(session.voice)).toEqual(during);
  await session.voice.getByRole('button', { name: 'End', exact: true }).click();

  const chat = page.locator('.edit-workspace-chat');
  await expect(chat.getByText('I can add a ladder by the door.')).toBeVisible();
  await expect(chat.getByText('The door is lit.')).toBeVisible();
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => bubbleMargins(chat), { message: `${width}x${height}` }).toEqual(during);
  }
});

/** A running task whose chat already has a typed line and its answer. */
async function installTypedLines(page: Page) {
  const task = { ...job, gameId: 'game', aiurIssueNumber: null };
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [task] } }));
  const lines = [
    message('m_1', 'text', { actor: 'creator', text: 'Light the door.' }),
    message('m_2', 'text', { text: 'The door is lit.' }),
  ].map((line, index) => `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(line)}\n\n`);
  await page.route(`**/api/v1/jobs/${job.id}/chat*`, (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: lines.join('') }),
  );
}

test('VoiceLive lights the reply as its audio plays', async ({ page }, testInfo) => {
  const session = await installEditVoiceFixture(page);
  const { voice, send } = session;
  await session.start();
  const unheard = voice.locator('.ogm-voice-interim');

  send({ type: 'transcript', kind: 'final', text: 'Can the torches flicker a bit more, like a real flame?' });
  // Six seconds of 24 kHz silence. ElevenLabs can tag a reply's audio and caption with different ids.
  const second = Buffer.alloc(48_000).toString('base64');
  for (let index = 0; index < 6; index += 1)
    send({ type: 'agent_audio', turn_id: '7', format: 'pcm_24000', data_b64: second });
  const reply = "Sure. I'll add a soft flicker to every torch and send you a clip.";
  send({ type: 'agent_text', turn_id: 'builder-1', text: reply, final: true });

  await expect.poll(() => unheard.count()).toBeGreaterThan(8);
  await expect.poll(async () => (await unheard.count()) < 8, { timeout: 10_000 }).toBe(true);
  await artifactShot(page, { path: testInfo.outputPath('voice-live-speaking.png') });
  await expect(unheard).toHaveCount(0, { timeout: 10_000 });
  await expect(voice.locator('[data-speaker="assistant"]')).toContainText(reply);
});
