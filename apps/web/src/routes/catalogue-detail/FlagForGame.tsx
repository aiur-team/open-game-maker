import { useQuery } from '@tanstack/react-query';
import { takeMicrophone } from '@ogm/voice-client';
import { useEffect, useRef, useState } from 'react';
import { GlassAssetFlag } from '../../components/glass';
import { api } from '../../lib/api/client';
import type { GameSummary } from '../games/types';
import { flagText, sendFlag, type FlaggedAsset } from './flag';

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};
type RecognitionCtor = new () => Recognition;

function recognition(): RecognitionCtor | undefined {
  const host = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition;
}

/** The catalogue's flag-for-a-game flow: pick one of the creator's games, write a note, send it to that game's agent. */
export function FlagForGame({ asset, image, onClose }: { asset: FlaggedAsset; image?: string; onClose(): void }) {
  const games = useQuery({ queryKey: ['games'], queryFn: () => api<{ games: GameSummary[] }>('/games') });
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [listening, setListening] = useState<Recognition>();
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => listening?.stop(), [listening]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  const editable = (games.data?.games ?? []).filter((game) => game.canEdit && game.creationStatus !== 'creating');
  const Speech = recognition();

  function dictate() {
    if (listening) return listening.stop();
    if (!Speech) return;
    const session = new Speech();
    const before = note.trim();
    session.continuous = true;
    session.interimResults = true;
    session.onresult = (event) => {
      const heard = Array.from(event.results, (result) => result[0]?.transcript ?? '').join('');
      setNote([before, heard.trim()].filter(Boolean).join(' '));
    };
    session.onend = () => setListening(undefined);
    takeMicrophone(() => session.stop());
    session.start();
    setListening(session);
  }

  async function send(gameId: string, text: string) {
    const game = editable.find((entry) => entry.id === gameId);
    if (!game) return;
    listening?.stop();
    setPending(true);
    setFailed(false);
    try {
      await sendFlag({
        gameId,
        text: flagText(asset, game.title, text, window.location.origin),
        ...(file ? { image: file } : {}),
      });
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="ogm-asset-flag-scrim" aria-hidden="true" onClick={onClose} />
      <GlassAssetFlag
        asset={{ title: asset.title, pack: asset.pack, image: image ?? '' }}
        games={editable.map((game) => ({
          id: game.id,
          title: game.title,
          image: game.coverUrl ?? game.logoUrl ?? '',
          comingSoonLogo: game.releaseState === 'coming_soon' && !game.coverUrl && !!game.logoUrl,
        }))}
        note={note}
        pending={pending}
        attached={!!file}
        dictating={!!listening}
        canDictate={!!Speech}
        onNoteChange={setNote}
        onClose={onClose}
        onAttach={() => (file ? setFile(undefined) : picker.current?.click())}
        onDictate={dictate}
        onSend={(gameId, text) => void send(gameId, text)}
      />
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          setFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {failed && (
        <p role="alert" className="ogm-asset-flag-error">
          Couldn't send. Try again.
        </p>
      )}
    </>
  );
}
