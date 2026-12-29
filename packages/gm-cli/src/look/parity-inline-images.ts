/** Inline CSS images have no response to verify, so each must be a plain URL that the browser can decode. */
export async function inlineCssImages(): Promise<string[]> {
  const found = new Set<string>();
  const properties = [
    'background-image',
    'mask-image',
    '-webkit-mask-image',
    'border-image-source',
    'list-style-image',
    'content',
    'cursor',
  ];
  for (const element of document.querySelectorAll('*')) {
    for (const pseudo of [null, '::before', '::after']) {
      const style = getComputedStyle(element, pseudo);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (pseudo && (style.content === 'none' || style.content === 'normal')) continue;
      for (const property of properties) {
        const value = style.getPropertyValue(property);
        const urls = [...value.matchAll(/url\("(data:image\/[^"\\]*)"\)/gi)].map(([, url]) => url!);
        if (urls.length !== (value.match(/data:image\//gi) ?? []).length)
          return ['inline CSS image cannot be verified'];
        for (const url of urls) found.add(url);
      }
    }
  }
  const decoded = await Promise.allSettled(
    [...found].map((url) => {
      const image = new Image();
      image.src = url;
      return image.decode();
    }),
  );
  return decoded.some(({ status }) => status === 'rejected') ? ['inline CSS image cannot be verified'] : [];
}
