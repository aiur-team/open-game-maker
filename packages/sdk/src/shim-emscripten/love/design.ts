import type { ControlDecl, GameManifest } from '@ogm/contracts';
import type { z } from 'zod';

import type { ExternalGameEditor } from '../../external/boot.js';

const escapes: Record<string, string> = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\0': '\\000' };

/* The pinned glue's UTF-8 writer joins a lone surrogate with the next character, which could be the closing quote. */
const luaString = (value: string) =>
  `"${value.replace(/\p{Surrogate}/gu, '\ufffd').replace(/[\\"\n\r\0]/gu, (found) => escapes[found]!)}"`;

/** A Lua table literal or value. Text is always quoted data. A record leaves out what is `null` or `undefined`. */
export function luaTable(value: unknown): string {
  if (typeof value === 'string') return luaString(value);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`A LÖVE design cannot hold ${value}`);
    return String(value);
  }
  /* `Array.from` also visits a hole, which would shift every later item. */
  if (Array.isArray(value)) return `{${Array.from(value, luaTable).join(',')}}`;
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value)
      .filter(([, item]) => item !== undefined && item !== null)
      .map(([key, item]) => `[${luaString(key)}]=${luaTable(item)}`);
    return `{${fields.join(',')}}`;
  }
  throw new Error(`A LÖVE design cannot hold ${value === null ? 'null' : typeof value}`);
}

export interface LoveDesign<D> {
  schema: z.ZodType<D>;
  controls: ControlDecl[];
}

/** The engine's side of the editor, there once the engine is ready. */
interface LoveDesignEngine {
  ogmSend?(name: 'design' | 'action', text: string): void;
}

/** Each global control's value under its id. A game has no entities, so scoped controls have no value to send. */
function controlValues(design: unknown, controls: ControlDecl[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const { id, scope, path, default: fallback } of controls) {
    if (scope !== 'global') continue;
    const found = path
      .split('/')
      .slice(1)
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
      .reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], design);
    const value = found ?? fallback;
    if (value !== undefined && value !== null) values[id] = value;
  }
  return values;
}

/** Carries the editor's values and buttons to `love.ogm`. The editor holds no state of the running game. */
export function createLoveEditor<D>(manifest: GameManifest, { schema, controls }: LoveDesign<D>) {
  let engine: LoveDesignEngine | undefined;
  let values: Record<string, unknown> = {};
  const waiting: string[] = [];
  const sendDesign = (next: Record<string, unknown>, changed: string[]) =>
    engine?.ogmSend?.('design', luaTable({ design: next, changed }));
  const editor: ExternalGameEditor<D> = {
    manifest,
    designSchema: schema,
    controls,
    mount(_host, design) {
      values = controlValues(design, controls);
      return {
        applyDesign(next) {
          const table = controlValues(next, controls);
          const changed = controls
            .map(({ id }) => id)
            .filter((id) => JSON.stringify(table[id]) !== JSON.stringify(values[id]));
          if (changed.length) sendDesign(table, changed);
          values = table;
          return 'live';
        },
        editorAction(id) {
          if (engine) engine.ogmSend?.('action', id);
          else waiting.push(id);
        },
        pause() {},
        resume() {},
        dispose() {
          engine = undefined;
        },
      };
    },
  };
  return {
    editor,
    /** The first table goes in before the game's own code loads. */
    ready(module: object) {
      engine = module as LoveDesignEngine;
      sendDesign(values, []);
      for (const id of waiting.splice(0)) engine.ogmSend?.('action', id);
    },
  };
}
