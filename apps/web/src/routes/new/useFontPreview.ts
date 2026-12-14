import { useEffect, useId, useState } from 'react';
import { catalogueMediaUrl } from '../catalogue/api';

/** Load an owned catalogue font for a preview without registering it after the preview has gone away. */
export function useFontPreview(source: string | undefined, weight = '400', style = 'normal'): string | undefined {
  const safeSource = catalogueMediaUrl(source);
  const id = useId().replaceAll(/[^a-zA-Z0-9]/g, '');
  const family = `ogm-preview-${id}`;
  const [loadedSource, setLoadedSource] = useState<string>();

  useEffect(() => {
    if (!safeSource || typeof FontFace === 'undefined' || !document.fonts) return;
    const controller = new AbortController();
    let active = true;
    let installed: FontFace | undefined;
    void (async () => {
      const response = await fetch(safeSource, { credentials: 'include', signal: controller.signal });
      if (!response.ok) throw new Error('Font preview unavailable');
      const bytes = await response.arrayBuffer();
      if (!active) return;
      const face = await new FontFace(family, bytes, { weight, style }).load();
      if (!active) return;
      document.fonts.add(face);
      installed = face;
      setLoadedSource(safeSource);
    })().catch(() => {
      // The browser's fallback face remains visible if a font cannot be loaded.
    });
    return () => {
      active = false;
      controller.abort();
      if (installed) document.fonts.delete(installed);
    };
  }, [family, safeSource, weight, style]);

  return safeSource && safeSource === loadedSource ? family : undefined;
}
