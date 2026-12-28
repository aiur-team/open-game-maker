import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  editorAssetDraftKey,
  executorAssetDraftKey,
  newGameAssetDraftKey,
  readChatAssets,
  removeChatAssets,
  resetChatAssetDrafts,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import type { AssetBrowserItem, AssetBrowserVote } from '../glass/asset-browser/types';
import { resetLocalReviewDrafts } from './local-reviews';
import { useAssetRatings } from './use-asset-ratings';

type Rating = [item: AssetBrowserItem | AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string];
const knight = { id: 'knight', name: 'Knight' };
const mage = { id: 'mage', name: 'Mage' };
const category = { id: 'category:visual', name: 'Visual', categoryPath: ['visual'] };
const editorChat = editorAssetDraftKey('game', 'main');
const thread = executorAssetDraftKey;

/** What each game has on record. */
let games: Record<string, Map<string, { vote: AssetBrowserVote; note?: string }>>;
const recordOf = (gameId = '') => (games[gameId] ??= new Map());
/** The answer of a game that does not save a rating. */
let refuse: (rating: { ids: string[]; note?: string }) => Response | undefined;

beforeEach(() => {
  games = {};
  refuse = () => undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const [, gameId, list] = /games\/(\w+)\/assets\/(.+)$/.exec(url)!;
    const rating = JSON.parse(String(init.body)) as { ids: string[]; note?: string };
    const refusal = refuse(rating);
    if (refusal) return refusal;
    for (const id of rating.ids) {
      if (list === 'decisions') recordOf(gameId).delete(id);
      else recordOf(gameId).set(id, { vote: list === 'allowlist' ? 'want' : 'avoid', note: rating.note });
    }
    return Response.json({ ok: true });
  });
});
afterEach(() => {
  cleanup();
  resetChatAssetDrafts();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

/** The ratings of a browser that attaches to a chat, or that saves straight to the game when it has none. */
function openBrowser(gameId?: string, chat?: string, loaded = true) {
  const client = new QueryClient();
  const { result, unmount } = renderHook(
    () => {
      const record = [...recordOf(gameId)].map(([id, rating]) => ({ id, source: 'Chat', at: '', ...rating }));
      const allowed = record.filter(({ vote }) => vote === 'want').map(({ id }) => id);
      return useAssetRatings({
        surface: 'drawer',
        gameId,
        draftKey: JSON.stringify([chat, gameId]),
        limit: 100,
        approved: loaded ? { ids: allowed, packs: [], excluded: [] } : undefined,
        dislikes: new Map(record.filter(({ vote }) => vote === 'avoid').map((entry) => [entry.id, entry])),
        onAttach: chat ? (items) => stageChatAssets(chat, items) : undefined,
        onNotice: vi.fn(),
      });
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return {
    rate: (...[item, vote, note]: Rating) => act(async () => void result.current.apply([item].flat(), vote, note)),
    attach: (item: AssetBrowserItem) => act(async () => void result.current.attach?.([item])),
    remove: (item: AssetBrowserItem) => act(async () => result.current.list?.onRemove(item)),
    /** A chat's browser closes with it. */
    send: async () => {
      await act(async () => result.current.queue?.onSend());
      unmount();
    },
  };
}
async function rateInChat(chat: string, gameId: string | undefined, ...rating: Rating) {
  const browser = openBrowser(gameId, chat);
  await browser.rate(...rating);
  await browser.send();
}
const waitingIn = (chat: string) => readChatAssets(chat).map(({ id, review, note }) => [id, review, note]);

it.each([
  ['the chat of a game', editorChat, 'game', knight],
  ['the creator’s own thread', thread, 'game', knight],
  ['the conversation of a ticket', ':r1:', 'game', knight],
  ['a chat without a game', newGameAssetDraftKey, undefined, knight],
  ['any chat as a whole category', editorChat, 'game', category],
])('takes an asset out of %s when its rating is taken back', async (_, chat, gameId, item) => {
  // One that was attached without a thumb stays.
  stageChatAssets(chat, [mage]);
  await rateInChat(chat, gameId, item, 'avoid', 'Too dark');
  expect(waitingIn(chat)[1]).toEqual([item.id, 'avoid', 'Too dark']);
  await rateInChat(chat, gameId, item, undefined, '');
  // Attached once more, an asset keeps the thumb it follows.
  stageChatAssets(chat, [item]);
  expect(waitingIn(chat)).toEqual([
    ['mage', undefined, undefined],
    [item.id, 'avoid', undefined],
  ]);
  await rateInChat(chat, gameId, item, null, '');
  expect(waitingIn(chat)).toEqual([['mage', undefined, undefined]]);
});

it('takes the note of a game’s thumbs-down along when only the thumb is taken back', async () => {
  await rateInChat(editorChat, 'game', knight, 'avoid', 'Too dark');
  await rateInChat(editorChat, 'game', knight, null);
  expect(waitingIn(editorChat)).toEqual([]);
});

it.each([
  ['an asset without a game', undefined, knight],
  ['a whole category', 'game', category],
])('keeps a note that is left on %s in the browser until it is sent', async (_, gameId, item) => {
  await rateInChat(editorChat, gameId, item, 'avoid', 'Too dark');
  const browser = openBrowser(gameId, editorChat);
  await browser.rate(item, null);
  expect(waitingIn(editorChat)).toEqual([]);
  await browser.send();
  expect(waitingIn(editorChat)).toEqual([[item.id, undefined, 'Too dark']]);
});

it('brings every chat up to date when a screen without one rates the asset for the same game', async () => {
  const otherGame = editorAssetDraftKey('other', 'main');
  const chats = [editorChat, thread, otherGame];
  await rateInChat(editorChat, 'game', knight, 'avoid', 'Too dark');
  await rateInChat(thread, 'game', knight, 'avoid', 'Too dark');
  await rateInChat(otherGame, 'other', knight, 'avoid', 'Too dark');
  const inOtherGame = [['knight', 'avoid', 'Too dark']];

  const onItsWay = readChatAssets(editorChat);
  const slot = openBrowser('game');
  await slot.rate(knight, 'want');
  removeChatAssets(editorChat, onItsWay);
  const wanted = [['knight', 'want', undefined]];
  expect(chats.map(waitingIn)).toEqual([wanted, wanted, inOtherGame]);

  await slot.rate(knight, 'avoid', 'Too bright');
  const avoided = [['knight', 'avoid', 'Too bright']];
  expect(chats.map(waitingIn)).toEqual([avoided, avoided, inOtherGame]);

  await openBrowser('game').rate(knight, 'avoid', '');
  const withoutNote = [['knight', 'avoid', undefined]];
  expect(chats.map(waitingIn)).toEqual([withoutNote, withoutNote, inOtherGame]);

  await slot.rate(knight, null);
  expect(chats.map(waitingIn)).toEqual([[], [], inOtherGame]);
});

it.each([
  ['want', 'with its note'],
  ['avoid', 'with its note'],
  ['avoid', 'after its note'],
] as const)('leaves an asset alone that gets the thumb it already has: %s, %s', async (vote, sent) => {
  await rateInChat(editorChat, 'game', mage, vote === 'want' ? 'avoid' : 'want');
  if (sent === 'after its note') await rateInChat(editorChat, 'game', knight, undefined, 'For the boss');
  await rateInChat(editorChat, 'game', knight, vote, sent === 'with its note' ? 'For the boss' : undefined);
  const [, onItsWay] = readChatAssets(editorChat);
  await openBrowser('game').rate([mage, knight], vote);
  expect(waitingIn(editorChat)).toEqual([
    ['mage', vote, undefined],
    ['knight', vote, 'For the boss'],
  ]);
  // The same object, or it would stay behind when the message that has it arrives.
  expect(readChatAssets(editorChat)[1]).toBe(onItsWay);
});

it.each([
  ['the other thumb', 'want', [['knight', 'want', undefined]]],
  ['no thumb', null, []],
] as const)('gives no other chat a note that comes with %s', async (_, vote, inThread) => {
  await rateInChat(thread, 'game', knight, 'avoid', 'Is he free to use?');
  await rateInChat(editorChat, 'game', knight, vote, 'Put him at the gate');
  expect(waitingIn(thread)).toEqual(inThread);
  expect(waitingIn(editorChat)).toEqual([['knight', vote ?? undefined, 'Put him at the gate']]);
});

it.each([
  ['in its own browser', editorChat, [null, 'want'], 'want'],
  ['to the other one there', editorChat, [null, 'avoid'], 'avoid'],
  ['in another chat', thread, [null, 'avoid'], 'avoid'],
  ['on a screen without a chat', undefined, ['want', 'avoid'], 'avoid'],
] as const)('keeps a note that only the chat has when a thumb is corrected %s', async (_, chat, taps, vote) => {
  await rateInChat(editorChat, 'game', knight, 'want', 'For the boss');
  const browser = openBrowser('game', chat);
  for (const tap of taps) await browser.rate(knight, tap);
  await browser.send();
  expect(waitingIn(editorChat)).toEqual([['knight', vote, 'For the boss']]);
});

it('keeps the thumb of an asset that only gets a note', async () => {
  await rateInChat(editorChat, 'game', [knight, mage], 'want');
  const browser = openBrowser('game', editorChat);
  await browser.rate(knight, undefined, 'For the boss');
  await browser.rate(mage, null);
  await browser.send();
  expect(waitingIn(editorChat)).toEqual([['knight', 'want', 'For the boss']]);
});

it('takes a category out of the chat when its new thumb is removed before it was sent', async () => {
  await rateInChat(editorChat, 'game', category, 'avoid', 'Too dark');
  const browser = openBrowser('game', editorChat);
  await browser.rate(category, 'want');
  expect(waitingIn(editorChat)).toEqual([[category.id, 'avoid', 'Too dark']]);
  await browser.remove(category);
  expect(waitingIn(editorChat)).toEqual([]);
});

it('takes an asset out of the chat when the unsent thumb it was attached with is removed', async () => {
  await openBrowser('game', editorChat).rate(knight, 'want');
  await openBrowser('game', editorChat, false).attach(knight);
  expect(waitingIn(editorChat)).toEqual([['knight', 'want', undefined]]);
  await openBrowser('game', editorChat).remove(knight);
  expect(waitingIn(editorChat)).toEqual([]);
});

it('follows a thumb only once the game has saved it', async () => {
  await rateInChat(editorChat, 'game', knight, 'avoid', 'Too dark');
  const slot = openBrowser('game');
  refuse = () => new Response(null, { status: 503 });
  await slot.rate(knight, 'want');
  expect(waitingIn(editorChat)).toEqual([['knight', 'avoid', 'Too dark']]);
  refuse = () => undefined;
  await slot.rate(knight, 'want');
  expect(waitingIn(editorChat)).toEqual([['knight', 'want', undefined]]);
});

it('leaves an asset alone that the game no longer finds', async () => {
  await rateInChat(editorChat, 'game', [knight, mage], 'avoid');
  refuse = ({ ids }) =>
    ids.includes('knight') ? Response.json({ error: 'unknown_asset' }, { status: 400 }) : undefined;
  await openBrowser('game').rate([knight, mage], 'want');
  expect(waitingIn(editorChat)).toEqual([
    ['knight', 'avoid', undefined],
    ['mage', 'want', undefined],
  ]);
});

it('puts no note into the chat that the game refused', async () => {
  await rateInChat(editorChat, 'game', knight, 'avoid', 'Too dark');
  refuse = ({ note }) =>
    note ? Response.json({ verdict: { reasons: [{ code: 'pii' }] } }, { status: 403 }) : undefined;
  await openBrowser('game').rate(knight, 'avoid', 'Looks like 12 Rainy Lane');
  expect(waitingIn(editorChat)).toEqual([['knight', 'avoid', undefined]]);
});
