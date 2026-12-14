export type Part = {
  name: string;
  kind: 'panel' | 'board' | 'button' | 'text' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  text?: string;
  fontSize?: number;
  fontWeight?: number;
  borderRadius?: number;
  borderColor?: string;
  borderWidth?: number;
  assetDescription?: string;
  /** Replaceable image cut from the source, until a real asset is chosen. */
  standIn?: string;
};

const escapeHtml = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Produce an editable first approximation; only image parts point at replaceable stand-in files. */
export function scaffold(width: number, height: number, parts: Part[], background = '#ffffff'): string {
  // Paint larger parts first, so a frame or panel never covers the controls inside it.
  const painted = [...parts].sort((a, b) => b.width * b.height - a.width * a.height);
  const nodes = painted.map((part) => {
    const styles = [
      `left:${part.x}px`,
      `top:${part.y}px`,
      `width:${part.width}px`,
      `height:${part.height}px`,
      part.kind === 'text' ? `color:${part.color}` : `background:${part.color}`,
      ...(part.standIn ? [`background:url(${part.standIn}) 0 0/100% 100% no-repeat ${part.color}`] : []),
      ...(part.fontSize ? [`font-size:${part.fontSize}px`] : []),
      ...(part.fontWeight ? [`font-weight:${part.fontWeight}`] : []),
      ...(part.borderRadius ? [`border-radius:${part.borderRadius}px`] : []),
      ...(part.borderWidth && part.borderColor ? [`border:${part.borderWidth}px solid ${part.borderColor}`] : []),
    ].join(';');
    const asset =
      (part.assetDescription ? ` data-asset-needed="${escapeHtml(part.assetDescription)}"` : '') +
      (part.standIn ? ` data-stand-in="${escapeHtml(part.standIn)}"` : '');
    return `  <div data-part="${escapeHtml(part.name)}"${asset} style="${styles}">${escapeHtml(part.text ?? '')}</div>`;
  });
  return `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Screen artboard</title>\n<style>html,body{margin:0} .artboard{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:${background};font-family:Arial,sans-serif} [data-part]{position:absolute;box-sizing:border-box}</style></head>\n<body><main class="artboard">\n${nodes.join('\n')}\n</main></body>\n</html>\n`;
}
