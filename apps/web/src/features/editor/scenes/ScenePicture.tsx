import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { sceneList, type ListedScene } from './scene-api';
import { drawScenePicture } from './scene-picture';
import { savedScene } from './use-blank';

/**
 * A scene's own picture in its row (V2ScenePool.dc.html), as it was saved last. It is drawn once the row is in view;
 * until then, and for a scene that can't be drawn here, `fallback` stands in.
 */
export function ScenePicture({
  gameId,
  scene: { id, rev },
  fallback,
}: {
  gameId: string;
  scene: ListedScene;
  fallback: ReactNode;
}) {
  const client = useQueryClient();
  const place = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !place.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setSeen(true);
    });
    observer.observe(place.current);
    return () => observer.disconnect();
  }, [seen]);
  const { data } = useQuery({
    queryKey: [...sceneList(gameId).queryKey, id, 'picture', rev],
    queryFn: async ({ signal }) => drawScenePicture(await client.fetchQuery(savedScene(gameId, { id, rev })), signal),
    enabled: seen,
    retry: false,
    staleTime: Infinity,
    /* The last picture stays while the one of a new revision is drawn. */
    placeholderData: (last) => last,
  });
  if (data) return <img src={data} alt="" />;
  return seen ? (
    fallback
  ) : (
    <span ref={place} className="pp">
      {fallback}
    </span>
  );
}
