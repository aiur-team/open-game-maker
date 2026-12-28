import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { expect, it } from 'vitest';

it('keeps room sends on the reviewed literal-message allowlist', () => {
  const webRoot = process.cwd();
  const roomRoot = resolve(webRoot, 'src/features/room');
  const files = productionFiles(roomRoot).concat(
    resolve(webRoot, 'src/routes/game/GameScreen.tsx'),
    resolve(webRoot, 'src/routes/game/save-mode.ts'),
  );
  const calls = files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => `${relative(webRoot, file)}: ${line.trim()}`)
      .filter((line) => line.includes('.send(')),
  );

  expect(calls).toEqual([
    "src/features/room/RoomControls.tsx: roomSession.send({ t: 'kick', userId });",
    "src/features/room/RoomLayer.tsx: onClick={() => session.send({ t: 'net.ready', ready: !localSeat.ready })}",
    "src/features/room/RoomLayer.tsx: onClick={() => session.send({ t: 'net.start.request' })}",
    // This reply goes to the game frame, not the room wire.
    'src/features/room/game-room-request.ts: options.send({',
    'src/features/room/session.ts: send: (message) => client.send(message),',
    // A saved revision goes by its number: no patch of the design may join this line.
    "src/features/room/useHostBroadcast.ts: session?.send({ t: 'design.tx', tx: { ...saved, patches: [] } });",
    "src/features/room/useHostBroadcast.ts: session.send({ t: 'phase', to: playing ? 'playing' : 'editing' });",
    "src/features/room/useHostBroadcast.ts: session.send({ t: 'phase', to: 'playing' });",
    "src/features/room/useHostBroadcast.ts: session.send({ t: 'phase', to: 'editing' });",
    "src/features/room/useMenuRoomPause.ts: if (!pauseRequested.current) room.session.send({ t: 'match.pause.request' });",
    "src/features/room/useMenuRoomPause.ts: if (awayIntent.current && !awayRequested.current) room.session.send({ t: 'match.pause.request', away: true });",
    "src/features/room/useMenuRoomPause.ts: room.session?.send({ t: 'match.pause.request', away: false });",
    "src/features/room/useMenuRoomPause.ts: room.session?.send({ t: 'match.resume.request' });",
    "src/features/room/useRoomResume.ts: session?.send({ t: 'match.resume.request' });",
    "src/features/room/useRoomResume.ts: if (epoch !== undefined) session?.send({ t: 'match.away.vote', epoch, yes });",
    "src/features/room/useRoomRuntime.ts: play: () => session.send({ t: 'phase', to: 'playing' }),",
    "src/features/room/useRoomRuntime.ts: edit: () => session.send({ t: 'phase', to: 'editing' }),",
    "src/routes/game/GameScreen.tsx: if (roomId !== undefined && awayHold.current) room.session?.send({ t: 'match.resume.request' });",
    "src/routes/game/save-mode.ts: if (role === 'host') session?.send({ t: 'phase', to: next === 'play' ? 'playing' : 'editing' });",
  ]);
});

function productionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) return productionFiles(path);
      return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
    })
    .sort();
}
