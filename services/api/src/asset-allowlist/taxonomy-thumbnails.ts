import {
  readTaxonomyThumbnail,
  readTaxonomyThumbnailManifest,
  taxonomyThumbnailEligibility,
  taxonomyThumbnailNodeKey,
  type CatalogIndex,
  type TaxonomyNode,
  type TaxonomyThumbnail as Thumbnail,
  type TaxonomyThumbnailManifest as Manifest,
} from '@ogm/asset-cards';

type ThumbnailNode = Omit<TaxonomyNode, 'children'> & {
  thumbnail?: { url: string; url2x: string };
  children: ThumbnailNode[];
};

const digestIndex = new WeakMap<Manifest, Map<string, [string, Thumbnail][]>>();

function thumbsByDigest(manifest: Manifest) {
  let index = digestIndex.get(manifest);
  if (!index) {
    index = new Map();
    for (const [key, thumbnail] of Object.entries(manifest.nodes)) {
      for (const digest of new Set([thumbnail.digest, thumbnail.digest2x])) {
        const entries = index.get(digest) ?? [];
        entries.push([key, thumbnail]);
        index.set(digest, entries);
      }
    }
    digestIndex.set(manifest, index);
  }
  return index;
}

async function activeManifest(root: string | undefined) {
  return root ? readTaxonomyThumbnailManifest(root).catch(() => undefined) : undefined;
}

/** Attach persisted thumbnails without changing the cached taxonomy or rendering in an API request. */
export async function taxonomyThumbnailNodes(
  root: string | undefined,
  catalog: CatalogIndex,
  nodes: TaxonomyNode[],
  basePath: string,
): Promise<ThumbnailNode[]> {
  const manifest = await activeManifest(root);
  if (!manifest || !nodes.length) return nodes;
  const entries = new Map<string, Thumbnail>();
  const collect = (siblings: TaxonomyNode[], path: string[]) => {
    for (const node of siblings) {
      const branch = [...path, node.id];
      const key = taxonomyThumbnailNodeKey(branch);
      const entry = manifest.nodes[key];
      if (entry) entries.set(key, entry);
      collect(node.children, branch);
    }
  };
  collect(nodes, []);
  if (!entries.size) return nodes;
  const eligible = await taxonomyThumbnailEligibility(catalog, entries.values());
  const decorate = (siblings: TaxonomyNode[], path: string[]): ThumbnailNode[] =>
    siblings.map((node) => {
      const branch = [...path, node.id];
      const key = taxonomyThumbnailNodeKey(branch);
      const entry = entries.get(key);
      const children = decorate(node.children, branch);
      return entry && eligible(key, entry)
        ? {
            ...node,
            children,
            thumbnail: { url: `${basePath}/${entry.digest}`, url2x: `${basePath}/${entry.digest2x}` },
          }
        : { ...node, children };
    });
  return decorate(nodes, []);
}

export async function taxonomyThumbnailBytes(
  root: string,
  catalog: CatalogIndex,
  digest: string,
  kind?: Thumbnail['kind'],
) {
  const manifest = await activeManifest(root);
  if (!manifest) return undefined;
  const entries = thumbsByDigest(manifest)
    .get(digest)
    ?.filter(([, entry]) => !kind || entry.kind === kind);
  if (!entries) return undefined;
  const eligible = await taxonomyThumbnailEligibility(
    catalog,
    entries.map(([, entry]) => entry),
  );
  if (!entries.some(([key, entry]) => eligible(key, entry))) return undefined;
  return readTaxonomyThumbnail(root, digest);
}

export function taxonomyThumbnailResponse(bytes: Buffer, digest: string, ifNoneMatch?: string) {
  const etag = `"${digest}"`;
  const headers = {
    'Cache-Control': 'private, max-age=0, must-revalidate, immutable',
    ETag: etag,
    Vary: 'Cookie, Authorization',
  };
  if (ifNoneMatch === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(bytes), {
    headers: { ...headers, 'Content-Type': 'image/webp', 'Content-Length': String(bytes.length) },
  });
}
