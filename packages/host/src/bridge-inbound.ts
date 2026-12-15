import { gameHelloSchema, gameToHostSchema, type Envelope } from '@ogm/contracts/bridge';
import { gameManifestSchema } from '@ogm/contracts/game';
import { z } from 'zod';

const readyPadEnvelope = z.looseObject({
  t: z.literal('ready'),
  payload: z.looseObject({
    manifest: z.looseObject({
      portable: z.looseObject({ pad: z.record(z.string(), z.unknown()) }),
    }),
  }),
});
export const ignoredStartBindings = Symbol('ignoredStartBindings');
export type InboundEnvelope = Envelope<string, unknown> & { [ignoredStartBindings]?: string[] };

export function parseInbound(raw: unknown): InboundEnvelope | null {
  const message = gameToHostSchema.safeParse(raw);
  if (message.success && (message.data.t !== 'ready' || message.data.payload.manifest.portable)) {
    return message.data;
  }
  // The wire schema drops invalid optional fields. Inspect the original pad before losing its valid bindings.
  const ready = readyPadEnvelope.safeParse(raw);
  if (ready.success) {
    const { payload } = ready.data;
    const { manifest } = payload;
    const { portable } = manifest;
    const startActions = Object.keys(portable.pad).filter((action) => portable.pad[action] === 'start');
    if (startActions.length) {
      const pad = { ...portable.pad };
      // Validate the action names and other values with a legal placeholder before removing Start.
      for (const action of startActions) pad[action] = 'south';
      if (gameManifestSchema.shape.portable.safeParse({ ...portable, pad }).success) {
        for (const action of startActions) delete pad[action];
        const recovered = gameToHostSchema.safeParse({
          ...ready.data,
          payload: { ...payload, manifest: { ...manifest, portable: { ...portable, pad } } },
        });
        if (recovered.success) return { ...recovered.data, [ignoredStartBindings]: startActions };
      }
    }
  }
  if (message.success) return message.data;
  const hello = gameHelloSchema.safeParse(raw);
  return hello.success ? hello.data : null;
}
