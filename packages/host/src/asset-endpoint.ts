type ArtifactScope = {
  previewTicket?: string;
  liveTicket?: string;
};

export function artifactBytePath(
  gameId: string,
  buildId: string,
  { previewTicket, liveTicket }: ArtifactScope,
): string {
  if (previewTicket) return `/api/v1/artifacts/preview-bytes/${gameId}/${previewTicket}/${buildId}/`;
  if (liveTicket) return `/api/v1/artifacts/live-bytes/${gameId}/${liveTicket}/${buildId}/`;
  return `/api/v1/artifacts/bytes/${gameId}/${buildId}/`;
}
