import { useEffect, useRef, useState } from 'react';

/** Generate only thumbnails that are visible in the scrolling palette. */
export function SceneryThumbnail({ url }: { url: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState<string>();
  useEffect(() => {
    let active = true;
    let requested = false;
    let visible = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let observer: IntersectionObserver | undefined;
    setImage(undefined);
    const start = () => {
      if (!active || !visible || requested) return;
      requested = true;
      void import('./scenery-thumbnail-renderer')
        .then(({ renderSceneryThumbnail }) => renderSceneryThumbnail(url, 0, () => active && visible))
        .then((value) => {
          if (active) {
            setImage(value);
            observer?.disconnect();
          }
        })
        .catch(() => {
          if (!active) return;
          requested = false;
          if (!visible) return;
          retry = setTimeout(() => {
            retry = undefined;
            start();
          }, 5_000);
        });
    };
    const element = ref.current;
    if (element && typeof IntersectionObserver !== 'undefined') {
      visible = false;
      observer = new IntersectionObserver((entries) => {
        visible = entries.at(-1)?.isIntersecting ?? false;
        if (visible) {
          if (retry === undefined) start();
        } else if (retry !== undefined) {
          clearTimeout(retry);
          retry = undefined;
        }
      });
      observer.observe(element);
    } else start();
    return () => {
      active = false;
      if (retry !== undefined) clearTimeout(retry);
      observer?.disconnect();
    };
  }, [url]);
  return (
    <span ref={ref} className="scenery-thumbnail">
      {image ? <img src={image} alt="" /> : null}
    </span>
  );
}
