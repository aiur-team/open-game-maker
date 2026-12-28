type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

export async function finishVoiceLiveCall(
  live: Locator,
  conversation: Locator,
  timeout: number,
  capture: () => Promise<void>,
): Promise<void> {
  const transcript = live.getByRole('log', { name: 'Live voice transcript' });
  const spoken = transcript.locator('[data-speaker="user"] > span:not(.voice-live-speaker)').last();
  const reply = transcript
    .locator(
      '[data-speaker="user"] ~ [data-speaker="assistant"] > span:not(.voice-live-speaker, :has(.ogm-voice-interim))',
    )
    .first();
  await Promise.all([spoken.waitFor({ timeout }), reply.waitFor({ timeout })]);
  // Match the start of the finalized caption to identify its row after the call ends.
  const captions = (await Promise.all([spoken.innerText({ timeout }), reply.innerText({ timeout })])).map(leadWords);
  if (captions.some((text) => !text)) throw new Error('VoiceLive displayed an empty transcript');
  await capture();

  const click = (name: string) => live.getByRole('button', { name, exact: true }).click({ timeout });
  await click('Mute');
  await click('Unmute');
  await click('Back to chat');
  await live.waitFor({ state: 'hidden', timeout });
  await conversation.getByRole('button', { name: 'Show live voice', exact: true }).click({ timeout });
  await click('End');
  await live.waitFor({ state: 'hidden', timeout });

  await Promise.all(
    // A task's chat marks its messages `me` and `a`; the older chats name the speaker.
    [':is(.creator, .me)', ':is(.agent, .a)'].map((speaker, index) =>
      conversation
        .locator(`.build-chat-row.text${speaker}:visible`)
        .filter({ hasText: captions[index]! })
        .first()
        .waitFor({ timeout }),
    ),
  );
}

function leadWords(text: string): string {
  const [firstSentence = ''] = text.trim().split(/(?<=[.?!])\s+/u, 1);
  return firstSentence.split(/\s+/u).slice(0, 4).join(' ');
}
