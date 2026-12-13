export type FakePickerOptions = { id?: string; mode?: string };

declare global {
  interface Window {
    __fsa: {
      tree: Map<string, string>;
      writes: string[];
      reads: string[];
      aborts: string[];
      beforeClose?: (path: string) => Promise<void> | undefined;
      failClosePath?: string;
      failRemovePath?: string;
      pickerError?: string;
      pickerCalls: { options: FakePickerOptions; active?: boolean }[];
    };
  }
}

/** Install a card fixture with Playwright's addInitScript or directly in a unit test. */
export function fakeFsaInitScript(initialTree: Record<string, string>): void {
  const tree = new Map(Object.entries(initialTree));
  const dirs = new Set(['']);
  for (const path of tree.keys()) {
    const parts = path.split('/');
    parts.pop();
    for (let length = 1; length <= parts.length; length++) dirs.add(parts.slice(0, length).join('/'));
  }

  const state: Window['__fsa'] = { tree, writes: [], reads: [], aborts: [], pickerCalls: [] };
  window.__fsa = state;

  function childPath(parent: string, name: string): string {
    if (!name || name === '.' || name === '..' || /[/\\]/u.test(name)) throw new TypeError('Invalid entry name');
    return parent ? `${parent}/${name}` : name;
  }

  function missing(): DOMException {
    return new DOMException('The entry does not exist', 'NotFoundError');
  }

  function wrongKind(): DOMException {
    return new DOMException('The entry is of a different kind', 'TypeMismatchError');
  }

  function fileHandle(path: string, name: string): FileSystemFileHandle {
    return {
      kind: 'file',
      name,
      async getFile() {
        if (!tree.has(path)) throw missing();
        state.reads.push(path);
        return new File([tree.get(path)!], name);
      },
      async createWritable(options?: FileSystemCreateWritableOptions) {
        let pending = options?.keepExistingData ? (tree.get(path) ?? '') : '';
        return {
          async write(data: Blob | string) {
            pending = typeof data === 'string' ? data : await data.text();
          },
          async close() {
            await state.beforeClose?.(path);
            if (state.failClosePath === path) throw new DOMException('Write failed', 'UnknownError');
            tree.set(path, pending);
            state.writes.push(path);
          },
          async abort() {
            pending = '';
            state.aborts.push(path);
          },
        };
      },
    } as unknown as FileSystemFileHandle;
  }

  function directoryHandle(path: string, name: string): FileSystemDirectoryHandle {
    const prefix = path ? `${path}/` : '';
    async function* entries() {
      for (const entry of dirs) {
        const name = entry.slice(prefix.length);
        if (entry.startsWith(prefix) && name && !name.includes('/')) yield [name, directoryHandle(entry, name)];
      }
      for (const entry of tree.keys()) {
        const name = entry.slice(prefix.length);
        if (entry.startsWith(prefix) && !name.includes('/')) yield [name, fileHandle(entry, name)];
      }
    }
    return {
      kind: 'directory',
      name,
      entries,
      [Symbol.asyncIterator]: entries,
      async getDirectoryHandle(name: string, options?: FileSystemGetDirectoryOptions) {
        const child = childPath(path, name);
        if (tree.has(child)) throw wrongKind();
        if (options?.create) dirs.add(child);
        if (!dirs.has(child)) throw missing();
        return directoryHandle(child, name);
      },
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        const child = childPath(path, name);
        if (dirs.has(child)) throw wrongKind();
        if (!tree.has(child)) {
          if (!options?.create) throw missing();
          tree.set(child, '');
        }
        return fileHandle(child, name);
      },
      async removeEntry(name: string, options?: FileSystemRemoveOptions) {
        const child = childPath(path, name);
        if (state.failRemovePath === child) throw new DOMException('Removal failed', 'UnknownError');
        if (tree.delete(child)) return;
        if (!dirs.has(child)) throw missing();
        const descendants = (entry: string) => entry.startsWith(`${child}/`);
        if (!options?.recursive && ([...dirs].some(descendants) || [...tree.keys()].some(descendants))) {
          throw new DOMException('The directory is not empty', 'InvalidModificationError');
        }
        for (const entry of tree.keys()) if (descendants(entry)) tree.delete(entry);
        for (const entry of dirs) if (descendants(entry)) dirs.delete(entry);
        dirs.delete(child);
      },
    } as unknown as FileSystemDirectoryHandle;
  }

  Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true,
    value: async (options: FakePickerOptions = {}) => {
      state.pickerCalls.push({ options, active: window.navigator?.userActivation?.isActive });
      if (state.pickerError) throw new DOMException('Picker failed', state.pickerError);
      return directoryHandle('', 'SD card');
    },
  });
}
