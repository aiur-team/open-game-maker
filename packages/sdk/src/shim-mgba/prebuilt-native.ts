import type { ExternalMemfs } from '../external/storage.js';
import { isPortableRelativeFile, lstat, parentDirectories } from '../external/storage/memfs.js';
import type { PrebuiltModule } from '../shim-emscripten/prebuilt.js';
import type { MgbaPlaybackControls } from './boot.js';
import type { SramStore } from './module.js';
import { MGBA_MAX_SRAM_BYTES } from './save.js';

type NativeMgba = PrebuiltModule & {
  FS: ExternalMemfs;
  ogmHostInput?: boolean;
  cwrap(name: string, result: string, args: string[]): () => string;
  _simulate_input(player: number, button: number, value: number): void;
  _cmd_savefiles(): void;
  _refresh_save_files(): void;
  _system_restart(): void;
  _set_ff_ratio?(ratio: number): void;
  _toggle_fastforward?(active: number): void;
};

const saveRoot = '/data/saves/mGBA';
const configPath = '/home/web_user/.config/retroarch/retroarch.cfg';
const config = new TextEncoder().encode(
  'autosave_interval = 60\nblock_sram_overwrite = false\naudio_latency = 64\naudio_sync = false\n' +
    'video_vsync = true\nvideo_smooth = false\nsavefile_directory = "/data/saves"\n',
);

function ensureParents(fs: ExternalMemfs, path: string): void {
  for (const directory of parentDirectories(path)) {
    let stat = lstat(fs, directory);
    if (!stat) {
      fs.mkdir(directory);
      stat = fs.lstat(directory);
    }
    if (!fs.isDir(stat.mode)) throw new Error('mGBA path has a non-directory parent');
  }
}

function requiredModule(value: PrebuiltModule): NativeMgba {
  const module = value as NativeMgba;
  for (const name of [
    'cwrap',
    '_simulate_input',
    '_cmd_savefiles',
    '_refresh_save_files',
    '_system_restart',
  ] as const) {
    if (typeof module[name] !== 'function') throw new Error(`Missing mGBA export: ${name}`);
  }
  if (!module.FS) throw new Error('Missing mGBA filesystem');
  return module;
}

export function connectMgbaNative(
  raw: PrebuiltModule,
  romPath: string,
  sram: SramStore,
  onPlaybackStarted?: (controls: MgbaPlaybackControls) => void,
) {
  const module = requiredModule(raw);
  const fs = module.FS;
  const name = romPath.slice(1).replace(/\.[^.]+$/u, '');
  const savePath = `${saveRoot}/${name}.srm`;
  let running = false;
  ensureParents(fs, savePath);
  ensureParents(fs, configPath);
  fs.writeFile(configPath, config);
  module.ogmHostInput = true;
  const resolveSave = module.cwrap('save_file_path', 'string', []);
  const currentSave = () => {
    const path = resolveSave();
    const prefix = '/data/saves/';
    if (
      !path.startsWith(prefix) ||
      !isPortableRelativeFile(path.slice(prefix.length)) ||
      !path.endsWith(`/${name}.srm`)
    )
      throw new Error('Unexpected mGBA save path');
    for (const parent of parentDirectories(path)) {
      const stat = lstat(fs, parent);
      if (!stat || !fs.isDir(stat.mode)) throw new Error('mGBA save path has a non-directory parent');
    }
    return path;
  };
  const playbackStarted = () => {
    if (!onPlaybackStarted) return;
    try {
      if (!module._set_ff_ratio || !module._toggle_fastforward) throw new Error('Missing mGBA playback controls');
      onPlaybackStarted({
        setFastForwardRatio: (ratio) => module._set_ff_ratio!(ratio),
        toggleFastForward: (active) => module._toggle_fastforward!(active),
      });
    } catch (error) {
      console.warn('mGBA could not apply game playback settings', error);
    }
  };
  sram.attach({
    write: (bytes) => fs.writeFile(running ? currentSave() : savePath, bytes),
    flush() {
      module._cmd_savefiles();
      const path = currentSave();
      const stat = lstat(fs, path);
      if (!stat) return null;
      if (!fs.isFile(stat.mode) || stat.size > MGBA_MAX_SRAM_BYTES) throw new Error('Invalid mGBA save file');
      return fs.readFile(path);
    },
    reload() {
      module._refresh_save_files();
      module._system_restart();
      playbackStarted();
    },
  });
  return {
    input: module._simulate_input.bind(module),
    start(resume: boolean) {
      running = true;
      if (resume) module.resumeMainLoop?.();
    },
    playbackStarted,
  };
}
