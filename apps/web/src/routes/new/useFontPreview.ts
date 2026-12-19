import { useEffect, useId, useState } from 'react';
import { catalogueMediaUrl } from '../catalogue/api';

/** Return the loaded family, undefined while loading, or null when the preview is unavailable. */
export function useFontPreview(
  source: string | undefined,
  weight = '400',
  style = 'normal',
): string | null | undefined {
  const safeSource = catalogueMediaUrl(source);
  const id = useId().replaceAll(/[^a-zA-Z0-9]/g, '');
  const family = `ogm-preview-${id}`;
  const [result, setResult] = useState<{ source: string; weight: string; style: string; loaded: boolean }>();

  useEffect(() => {
    if (!safeSource || typeof FontFace === 'undefined' || !document.fonts) return;
    setResult(undefined);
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
      setResult({ source: safeSource, weight, style, loaded: true });
    })().catch(() => {
      if (active) setResult({ source: safeSource, weight, style, loaded: false });
    });
    return () => {
      active = false;
      controller.abort();
      if (installed) document.fonts.delete(installed);
    };
  }, [family, safeSource, weight, style]);

  if (source && (!safeSource || typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts))
    return null;
  if (!safeSource || result?.source !== safeSource || result.weight !== weight || result.style !== style)
    return undefined;
  return result.loaded ? family : null;
}
