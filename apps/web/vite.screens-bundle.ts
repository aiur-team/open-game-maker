import type { Plugin } from 'vite';

const STYLES = 'virtual:screen-styles';
const isStyle = (id: string) => /\.css(?:$|\?)/u.test(id);

/**
 * src/app/router.tsx (every screen but the first two) is a bundle of its own, loaded after the title (#3848).
 *
 * Its stylesheets stay in the entry's one file, in the order they had when the entry imported the screens directly:
 * screens override shared rules of equal weight by coming later. `virtual:screen-styles` imports them in that order.
 *
 * A visit that opens on another screen needs the bundle at once, so index.html asks for it before the entry has run.
 */
export function screensBundle(router: string): Plugin {
  let build = false;
  return {
    name: 'ogm-screens-bundle',
    configResolved: (config) => void (build = config.command === 'build'),
    resolveId: (source) => (source === STYLES ? `\0${STYLES}` : undefined),
    async load(id) {
      if (id !== `\0${STYLES}`) return undefined;
      // The dev server has no finished graph to read; importing the screens gives the same order.
      if (!build) return `import ${JSON.stringify(router)};`;
      const styles: string[] = [];
      const seen = new Set<string>();
      const visit = async (module: string): Promise<void> => {
        if (seen.has(module)) return;
        seen.add(module);
        const info = await this.load({ id: module, resolveDependencies: true });
        if (isStyle(module)) {
          /* Vite drops a CSS module that nothing here reads, and its rules would move to the later bundle. */
          info.moduleSideEffects = 'no-treeshake';
          styles.push(module);
          return;
        }
        /* Screens that load when they are opened (lazy-screen.tsx) keep their styles here too, in the same place. */
        for (const next of [...info.importedIds, ...info.dynamicallyImportedIds])
          if (!this.getModuleInfo(next)?.isExternal) await visit(next);
      };
      await visit(router);
      return styles.map((style) => `import ${JSON.stringify(style)};`).join('\n');
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        if (!bundle) return;
        const chunk = Object.values(bundle).find((file) => file.type === 'chunk' && file.moduleIds.includes(router));
        if (!chunk) throw new Error('missing the screens bundle');
        /* The files it always needs come with it; those of the entry are on the page already. */
        const entry = Object.values(bundle).find((file) => file.type === 'chunk' && file.isEntry)!.fileName;
        const files = [chunk.fileName, ...chunk.imports.filter((file) => file !== entry)];
        const links = files.map(
          (file) => `Object.assign(document.createElement('link'),{rel:'modulepreload',href:'/${file}'})`,
        );
        return [
          {
            tag: 'script',
            injectTo: 'head',
            children: `if(document.documentElement.dataset.ogmInitialSurface==='app')document.head.append(${links.join()})`,
          },
        ];
      },
    },
  };
}
