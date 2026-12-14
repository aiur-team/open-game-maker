import { readFileSync } from 'node:fs';

import type { ErrorObject, ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';

import type { AssetCard, MapLayoutSpec } from './card.generated.js';

export type { AssetCard, Clip, Font, Geometry, Image, Look, MapLayoutSpec, Rig } from './card.generated.js';

export const ASSET_CARD_SCHEMAS = ['ogm.asset-card/1.0', 'ogm.asset-card/1.1', 'ogm.asset-card/1.2'] as const;

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictTypes: false,
  strictRequired: false,
  allowUnionTypes: true,
});
const addFormats = addFormatsModule as unknown as (instance: Ajv2020) => Ajv2020;
addFormats(ajv);

function readSchema(relativePath: string): object {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as object;
}

// Compiled on first use: compiling at import cost every command that loads contracts about 2 s under load (#1896).
let cardValidator: ValidateFunction<AssetCard> | undefined;
let layoutValidator: ValidateFunction<MapLayoutSpec> | undefined;

function cardSchema(): ValidateFunction<AssetCard> {
  return (cardValidator ??= ajv.compile<AssetCard>(readSchema('../schemas/asset-card.schema.json')));
}

function errorsFor(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`);
}

function validate<T>(
  validator: ValidateFunction<T>,
  doc: unknown,
): { ok: true; value: T } | { ok: false; errors: string[] } {
  if (validator(doc)) return { ok: true, value: doc as T };
  return { ok: false, errors: errorsFor(validator.errors) };
}

export function validateCard(doc: unknown): { ok: true; card: AssetCard } | { ok: false; errors: string[] } {
  const result = validate(cardSchema(), doc);
  return result.ok ? { ok: true, card: result.value } : result;
}

/** Validate rights independently when other card metadata is not yet compatible with the card schema. */
export function validateCardRights(
  doc: unknown,
): { ok: true; rights: NonNullable<AssetCard['rights']> } | { ok: false; errors: string[] } {
  cardSchema();
  const rightsValidator = ajv.getSchema<NonNullable<AssetCard['rights']>>(
    'https://open-game-maker-2000.local/schemas/asset-card/1.0.json#/$defs/rights',
  );
  if (!rightsValidator) throw new Error('asset card rights schema is unavailable');
  const result = validate(rightsValidator, doc);
  return result.ok ? { ok: true, rights: result.value } : result;
}

export function validateLayoutSpec(doc: unknown): { ok: true; spec: MapLayoutSpec } | { ok: false; errors: string[] } {
  const result = validate(
    (layoutValidator ??= ajv.compile<MapLayoutSpec>(readSchema('../schemas/map-layout-spec.schema.json'))),
    doc,
  );
  return result.ok ? { ok: true, spec: result.value } : result;
}
