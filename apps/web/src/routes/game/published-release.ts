import type { PublishedCapability, PublishedRelease } from '../../features/editor/api';

export function getRunningReleaseId(
  gameId: string,
  buildId: string | undefined,
  launchResult: PublishedCapability | undefined,
  polledRelease: PublishedRelease | undefined,
): string | undefined {
  const launchRelease = launchResult?.available && launchResult.modified ? launchResult.value : undefined;
  return [launchRelease, polledRelease].find(
    (release) =>
      release?.gameId === gameId && release.buildId === buildId && typeof release.id === 'string' && !!release.id,
  )?.id;
}
