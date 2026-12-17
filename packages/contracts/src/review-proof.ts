const Required = /^[ \t]*(?:[-*][ \t]+)?Real-path proof required:/imu;
const Proof = /^[ \t]*(?:[-*][ \t]+)?Real-path proof:[ \t]*(?:<([^>\s]+)>|(\S+))[ \t]*\r?$/imu;

export function requiresRealPathProof(markdown: string): boolean {
  return Required.test(markdown);
}

/** Check the link's shape. The closer watches the recording to verify the flow and build. */
export function realPathRecording(comment: string): string | undefined {
  const match = Proof.exec(comment);
  const link = match?.[1] ?? match?.[2];
  if (!link?.startsWith('https://')) return undefined;
  try {
    const url = new URL(link);
    if (url.username || url.password) return undefined;
    const video = /\.(?:mp4|mov|webm)$/iu.test(url.pathname);
    const blob = /^\/blobs\/sha256\/[a-f0-9]{64}$/u.test(url.pathname);
    const attachment =
      url.hostname === 'github.com' && /^\/user-attachments\/assets\/[a-f0-9-]{36}$/iu.test(url.pathname);
    return video || blob || attachment ? link : undefined;
  } catch {
    return undefined;
  }
}
