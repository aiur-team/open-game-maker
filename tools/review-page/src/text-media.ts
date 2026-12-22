import { stageTextPaths, type MediaStager } from './media.ts';

/** Stage allowed local evidence and preserve links to remotely hosted media. */
export function textMedia(
  stager: Pick<MediaStager, 'stage'>,
  invalidAudio: string[],
): (text: string) => ReturnType<typeof stageTextPaths> {
  return (text) => {
    const local = stageTextPaths(
      text,
      (path) => stager.stage(path),
      (path) => {
        invalidAudio.push(path);
        console.error(`Quarantined invalid audio evidence: ${path}`);
      },
    );
    const remote = [
      ...text.matchAll(/https:\/\/[^\s)<>]+\.(png|jpe?g|webp|gif|mp4|webm|mp3|wav|ogg|m4a)(?:\?[^\s)<>]*)?/gi),
    ].map((match) => ({
      src: match[0],
      kind: /^(mp4|webm)$/i.test(match[1]!)
        ? ('video' as const)
        : /^(mp3|wav|ogg|m4a)$/i.test(match[1]!)
          ? ('audio' as const)
          : ('img' as const),
    }));
    const images = [...text.matchAll(/!\[[^\]]*\]\((https:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g)].map((match) => ({
      kind: 'img' as const,
      src: match[1]!,
    }));
    return [...local, ...remote, ...images];
  };
}
