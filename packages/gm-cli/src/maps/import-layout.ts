import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { loadInspirationCard, statusAllowed } from '@ogm/asset-cards';
import { collectionParts } from '@ogm/asset-cards/lock-entry';
import { layoutMetrics, layoutSourceMatches, polygonArea, validateLayoutSpec } from '@ogm/contracts';
import type { MapLayoutSpec } from '@ogm/contracts';

import { CommandError } from '../command.js';
import { libraryPath, relKey, sha256File, walk } from '../packs/hashwalk.js';
import { lockTargets } from '../packs/tag.js';

type Computed = MapLayoutSpec['tags']['computed'];
const INITIAL_COUNTS: Computed = {
  room_count: 0,
  connection_count: 0,
  loop_count: 0,
  entrance_count: 0,
  dead_end_count: 0,
  secret_count: 0,
  size_class: 'small',
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeLayout(input: unknown): MapLayoutSpec {
  if (!record(input) || !record(input.tags)) throw new CommandError('layout JSON needs a tags object');
  const result = validateLayoutSpec({ ...input, tags: { ...input.tags, computed: INITIAL_COUNTS } });
  if (!result.ok) throw new CommandError(`invalid map layout: ${result.errors.join('; ')}`);
  const spec = result.spec;
  if (spec.extraction.status !== 'extracted' || spec.rooms.length === 0)
    throw new CommandError('import requires an extracted layout with at least one room');
  const checks = spec.extraction.checks ?? [];
  if (checks.some((check) => !check.passed)) throw new CommandError('the extraction reports a failed layout check');
  for (const name of ['polygons-valid', 'no-room-overlap', 'connections-touch-rooms', 'graph-connected'] as const) {
    if (!checks.some((check) => check.name === name))
      throw new CommandError(`reviewed extraction is missing the "${name}" check`);
  }
  if (spec.grid.type !== 'none' && !checks.some((check) => check.name === 'grid-matches-image'))
    throw new CommandError('reviewed extraction is missing the "grid-matches-image" check');

  const rooms = new Set<string>();
  for (const room of spec.rooms) {
    const area = polygonArea(room.polygon);
    if (
      !Number.isFinite(area) ||
      area <= 0 ||
      room.polygon.some(([x, y]) => x < 0 || y < 0 || x > spec.grid.cols || y > spec.grid.rows)
    )
      throw new CommandError(`room "${room.id}" needs a positive-area polygon within the grid`);
    if (room.id === 'outside' || rooms.has(room.id))
      throw new CommandError(`duplicate or reserved room id "${room.id}"`);
    rooms.add(room.id);
    room.area_cells = area;
    room.size_class = area < 20 ? 'tiny' : area < 40 ? 'small' : area < 100 ? 'medium' : area < 300 ? 'large' : 'huge';
  }
  const connections = new Set<string>();
  let entranceCount = 0;
  for (const connection of spec.connections) {
    const { id, from, to } = connection;
    if (connections.has(id) || isDeepStrictEqual(from, to)) throw new CommandError(`invalid connection "${id}"`);
    connections.add(id);
    for (const endpoint of [from, to]) {
      if (typeof endpoint === 'string' && endpoint !== 'outside' && !rooms.has(endpoint))
        throw new CommandError(`connection "${id}" names unknown room "${endpoint}"`);
    }
    if (connection.type !== 'window' && (from === 'outside' || to === 'outside')) entranceCount++;
  }
  for (const feature of spec.features ?? []) {
    if (feature.room !== undefined && !rooms.has(feature.room))
      throw new CommandError(`feature "${feature.id}" names unknown room "${feature.room}"`);
  }

  const { room_count, connection_count, loop_count, dead_end_count, secret_count, total_area_cells } =
    layoutMetrics(spec);
  spec.tags.computed = {
    room_count,
    connection_count,
    loop_count,
    entrance_count: entranceCount,
    dead_end_count,
    secret_count,
    total_area_cells,
    size_class: room_count <= 5 ? 'small' : room_count <= 15 ? 'medium' : room_count <= 40 ? 'large' : 'huge',
  };
  spec.source.required_use = 'derive-layout';
  return spec;
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function currentJson(path: string): Promise<unknown> {
  try {
    if (!(await lstat(path)).isFile()) throw new CommandError('expected a regular JSON file inside the map library');
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

function samePublishedGraph(input: unknown, spec: MapLayoutSpec): boolean {
  if (isDeepStrictEqual(input, spec)) return true;
  const checked = validateLayoutSpec(input);
  if (!checked.ok || checked.spec.rooms.length !== spec.rooms.length) return false;
  const graph = structuredClone(checked.spec);
  graph.source.required_use ??= 'derive-layout';
  delete graph.tags.computed.level_change_count;
  delete graph.tags.computed.longest_path_rooms;
  for (const [index, room] of graph.rooms.entries()) {
    const expected = spec.rooms[index]!;
    if (room.area_cells === undefined && expected.area_cells !== undefined) room.area_cells = expected.area_cells;
    if (room.size_class === undefined && expected.size_class !== undefined) room.size_class = expected.size_class;
  }
  return isDeepStrictEqual(graph, spec);
}

async function existingLayoutPath(
  layouts: string,
  canonical: string,
  spec: MapLayoutSpec,
): Promise<string | undefined> {
  let found: string | undefined;
  const canonicalGraph = await currentJson(canonical);
  if (canonicalGraph !== undefined) {
    if (!samePublishedGraph(canonicalGraph, spec)) throw new CommandError(`layout "${spec.id}" already exists`);
    found = canonical;
  }
  for await (const file of walk(layouts, layouts)) {
    if (file.abs === canonical || !file.rel.endsWith('.layout.json')) continue;
    const graph = await currentJson(file.abs).catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error;
    });
    if (!record(graph) || graph.id !== spec.id || !record(graph.source) || graph.source.card_id !== spec.source.card_id)
      continue;
    if (found || !samePublishedGraph(graph, spec)) throw new CommandError(`layout "${spec.id}" already exists`);
    found = file.abs;
  }
  return found;
}

async function publishJson(path: string, data: unknown, replace: boolean): Promise<void> {
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    if (replace) await rename(temporary, path);
    else await link(temporary, path);
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
  }
}

export async function importLayout(assetsRoot: string, spec: MapLayoutSpec): Promise<string> {
  const root = await realpath(assetsRoot);
  const { slug: collection } = collectionParts(spec.source.card_id);
  const collectionRoot = join(root, 'inspiration', collection);
  if (!spec.id.startsWith(`layout:${spec.source.card_id.slice(3)}#`))
    throw new CommandError('layout id must be based on its source card id');
  if ((await realpath(collectionRoot).catch(() => undefined)) !== collectionRoot)
    throw new CommandError('the map collection must exist inside the library without symlinks');

  const lockStat = await lstat(join(collectionRoot, '.gm-tag.lock')).catch((error: unknown) => {
    if (!missing(error)) throw error;
  });
  if (lockStat && !lockStat.isFile()) throw new CommandError('the map collection lock must be a regular file');
  const release = await lockTargets([{ root: collectionRoot, slug: collection }]).catch((error: unknown) => {
    throw new CommandError(error instanceof Error ? error.message : String(error));
  });
  try {
    return await linkLayout(root, collectionRoot, spec);
  } finally {
    await release();
  }
}

async function linkLayout(root: string, collectionRoot: string, spec: MapLayoutSpec): Promise<string> {
  const loaded = await loadInspirationCard(root, spec.source.card_id).catch((error: unknown) => {
    throw new CommandError(error instanceof Error ? error.message : String(error));
  });
  if (!loaded) throw new CommandError(`no unique inspiration card for "${spec.source.card_id}"`);
  const { path: cardPath, raw, card, collectionPath, parent } = loaded;
  if (
    card.kind !== 'inspiration' ||
    card.subkind !== 'map' ||
    !raw.map ||
    raw.map.is_map === false ||
    raw.map.usable === 'no' ||
    !statusAllowed(card.kind, card.status)
  )
    throw new CommandError(`card "${card.id}" is not a searchable inspiration map`);
  if (!card.resolved.rights.uses.includes('derive-layout'))
    throw new CommandError(`card "${card.id}" does not permit derive-layout`);
  if (!layoutSourceMatches(spec, card))
    throw new CommandError('layout source content hash does not match the map card');
  if ((await realpath(cardPath)) !== cardPath) throw new CommandError('the map card path must not contain symlinks');

  const files = card.source?.files ?? [];
  const primary = files.find((file) => file.role === 'primary') ?? files.find((file) => file.role === undefined);
  const { version } = collectionParts(card.id);
  if (version === '.' || version === '..') throw new CommandError('invalid map collection version');
  const extracted = join(collectionRoot, version, 'extracted');
  const extractedInfo = await lstat(extracted).catch((error: unknown) => {
    if (!missing(error)) throw error;
  });
  const sourcePath = primary && libraryPath(extractedInfo ? extracted : collectionRoot, primary.path);
  if (
    !sourcePath ||
    primary?.sha256 !== spec.source.content_hash ||
    (await realpath(sourcePath).catch(() => undefined)) !== sourcePath ||
    !(await lstat(sourcePath)).isFile() ||
    `sha256:${await sha256File(sourcePath)}` !== spec.source.content_hash
  )
    throw new CommandError('layout source content hash could not be verified against the primary map file');
  const layouts = join(collectionRoot, 'layouts');
  const key = createHash('sha256')
    .update(JSON.stringify([spec.source.card_id, spec.id]))
    .digest('hex');
  const canonical = join(layouts, `${key}.layout.json`);
  const checkCards = async () => {
    if (!isDeepStrictEqual(await currentJson(cardPath), raw)) throw new CommandError('map card changed; retry import');
    if (!isDeepStrictEqual(await currentJson(collectionPath), parent))
      throw new CommandError('map collection card changed; retry import');
  };
  const linked = raw.map.layout_spec.id;
  if (linked && linked !== spec.id) throw new CommandError(`map card already links layout "${linked}"`);
  if (
    !linked &&
    Object.entries(raw.provenance).some(
      ([field, value]) =>
        value?.locked &&
        (field === '*' || field === 'map' || field === 'map.layout_spec' || field.startsWith('map.layout_spec.')),
    )
  )
    throw new CommandError('map layout association is locked on the source card');
  await mkdir(layouts, { recursive: true, mode: 0o700 });
  if ((await realpath(layouts)) !== layouts) throw new CommandError('the layouts path must not contain symlinks');
  const existing = await existingLayoutPath(layouts, canonical, spec);
  await checkCards();
  if (!existing) {
    if (linked) throw new CommandError(`map card links missing layout "${linked}"`);
    await publishJson(canonical, spec, false);
  }

  // Publish the graph first. A retry can finish linking the same graph after an interrupted card write.
  if (!linked) {
    await checkCards();
    raw.map.layout_spec = { id: spec.id, status: 'extracted', confidence: spec.extraction.confidence };
    await publishJson(cardPath, raw, true);
  }
  return relKey(root, existing ?? canonical);
}
