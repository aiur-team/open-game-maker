import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function previewName(effectId) {
  return effectId.replaceAll('/', '__').replace(/[^a-zA-Z0-9_.-]/g, '_');
}

/** Encode both formats in a sibling temp folder and publish them together after both encodes succeed. */
export function encodeAndPublish(webm, mp4, gif, run = (args) => execFileSync('ffmpeg', args), move = renameSync) {
  if (dirname(mp4) !== dirname(gif)) throw new Error('preview files must share an output directory');
  const staging = mkdtempSync(join(dirname(mp4), '.pixelfx-preview-'));
  const stagedMp4 = join(staging, basename(mp4));
  const stagedGif = join(staging, basename(gif));
  const backupMp4 = join(staging, 'previous.mp4');
  const backupGif = join(staging, 'previous.gif');
  let backedMp4 = false;
  let backedGif = false;
  let publishedMp4 = false;
  let preserveStaging = false;
  try {
    for (const args of encodeCommands(webm, stagedMp4, stagedGif)) run(args);
    if (existsSync(mp4)) {
      move(mp4, backupMp4);
      backedMp4 = true;
    }
    if (existsSync(gif)) {
      move(gif, backupGif);
      backedGif = true;
    }
    move(stagedMp4, mp4);
    publishedMp4 = true;
    move(stagedGif, gif);
  } catch (error) {
    const rollbackErrors = [];
    const rollback = (action) => {
      try {
        action();
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    };
    if (publishedMp4) rollback(() => rmSync(mp4, { force: true }));
    if (backedMp4) rollback(() => move(backupMp4, mp4));
    if (backedGif) rollback(() => move(backupGif, gif));
    if (rollbackErrors.length > 0) {
      preserveStaging = true;
      throw new AggregateError([error, ...rollbackErrors], `preview rollback failed; backups remain in ${staging}`);
    }
    throw error;
  } finally {
    if (!preserveStaging) rmSync(staging, { recursive: true, force: true });
  }
}

export function encodeCommands(webm, mp4, gif) {
  return [
    ['-v', 'error', '-y', '-i', webm, '-vf', 'fps=24,scale=iw*3:ih*3:flags=neighbor', '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4],
    ['-v', 'error', '-y', '-i', webm, '-filter_complex', '[0:v]fps=12,scale=iw*3:ih*3:flags=neighbor,split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', gif],
  ];
}
