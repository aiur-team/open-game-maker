import type { ControlContext } from './Inspector';

/** Carry the slot and the current editor branch through the catalogue without trusting a return URL from outside it. */
export function editorAssetCatalogueUrl(
  gameId: string,
  context: ControlContext,
  selectedEntity: string | undefined,
  editorSearch: string,
): string {
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const editor = new URLSearchParams(editorSearch);
  editor.set('mode', 'edit');
  editor.set('assetPicker', context.control.id);
  if (context.targets !== 'global' && selectedEntity) editor.set('assetPickerTarget', selectedEntity);
  else editor.delete('assetPickerTarget');
  const catalogue = new URLSearchParams(editorSearch);
  catalogue.delete('assetPicker');
  catalogue.delete('assetPickerTarget');
  catalogue.set('mode', 'edit');
  catalogue.set('add', '1');
  catalogue.set('kind', context.control.widget.kind === 'asset' ? context.control.widget.assetKind : '');
  catalogue.set('returnTo', `${gamePath}?${editor}`);
  if (context.control.widget.kind === 'asset' && context.control.widget.rigId)
    catalogue.set('rigId', context.control.widget.rigId);
  else catalogue.delete('rigId');
  return `${gamePath}/assets?${catalogue}`;
}

/** Only return to the same game's edit route; never redirect to an arbitrary URL. */
export function editorAssetReturnUrl(
  gameId: string,
  value: string | null,
  current?: URLSearchParams,
): string | undefined {
  if (!value || value.length > 8192) return undefined;
  try {
    const url = new URL(value, 'https://picker.invalid');
    if (
      url.origin !== 'https://picker.invalid' ||
      url.pathname !== `/g/${encodeURIComponent(gameId)}` ||
      url.searchParams.get('mode') !== 'edit' ||
      !url.searchParams.get('assetPicker')
    )
      return undefined;
    if (!current) return `${url.pathname}${url.search}`;
    const live = new URLSearchParams(current);
    for (const key of ['add', 'kind', 'rigId', 'returnTo', 'assetPicker', 'assetPickerTarget']) live.delete(key);
    live.set('mode', 'edit');
    live.set('assetPicker', url.searchParams.get('assetPicker')!);
    const target = url.searchParams.get('assetPickerTarget');
    if (target) live.set('assetPickerTarget', target);
    return `${url.pathname}?${live}`;
  } catch {
    return undefined;
  }
}
