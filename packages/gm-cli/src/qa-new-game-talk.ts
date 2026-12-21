import { dictateNewGameTurn } from './qa-new-game-voice.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

// Distinct, deliberately artificial messages are also canaries for the GitHub privacy check.
export const QA_TURNS = [
  'Make a small game about exploring a quiet forest, finding a hidden lantern and helping an owl. Recommend one scope. qa-private-canary-one',
  'I agree to your recommended scope. Please finish the scope so we can build it. qa-private-canary-two',
] as const;

const timeout = { timeout: 60_000 };

/** Talk by text and dictation on the same actual draft, then return the private-context canaries. */
export async function talk(page: Page, still: (name: string) => Promise<void>): Promise<readonly string[]> {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const composer = page.getByRole('textbox', { name: 'Type or talk', exact: true });
  const builder = page.locator('.talk-log .ogm-message-agent');
  const send = async (turn: string) => {
    await composer.fill(turn, timeout);
    await button('Send').click(timeout);
  };
  await builder.first().waitFor({ timeout: 180_000 });
  const before = await builder.count();
  const [typed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        /^\/api\/v1\/jobs\/draft(?:%3A|:)[^/]+\/chat$/iu.test(new URL(response.url()).pathname) &&
        response.request().method() === 'POST',
      timeout,
    ),
    send(QA_TURNS[0]),
  ]);
  if (!typed.ok()) throw new Error(`the typed New Game turn returned ${typed.status()}`);
  await builder.nth(before).waitFor(timeout);
  const afterTyped = await builder.count();
  const dictated = await dictateNewGameTurn(page, new URL(typed.url()).pathname);
  await builder.nth(afterTyped).waitFor(timeout);
  await still('talk-dictation');
  await send(QA_TURNS[1]);
  return [QA_TURNS[0], dictated, QA_TURNS[1]];
}
