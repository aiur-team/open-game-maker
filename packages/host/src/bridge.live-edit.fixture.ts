import type { Envelope } from '@ogm/contracts/bridge';

export function liveEditReply(
  message: Envelope<string, unknown>,
  override: unknown,
): Envelope<string, unknown> | undefined {
  if (!['mode:edit', 'mode:play', 'scene.apply', 'design.apply'].includes(message.t)) return undefined;
  if (override instanceof Error) throw override;
  const expected = message.t.startsWith('mode:')
    ? 'mode.changed'
    : message.t === 'scene.apply'
      ? 'scene.applied'
      : 'design.applied';
  if (override !== undefined && (override as Envelope<string, unknown>).t === expected)
    return { ...(override as Envelope<string, unknown>), replyTo: message.id };
  const payload = message.payload as { rev?: number };
  return {
    v: 1,
    id: 'live-reply',
    replyTo: message.id,
    ...(message.t.startsWith('mode:')
      ? { t: 'mode.changed', payload: { mode: message.t === 'mode:edit' ? 'edit' : 'play', ok: true } }
      : message.t === 'scene.apply'
        ? { t: 'scene.applied', payload: { ok: true } }
        : { t: 'design.applied', payload: { rev: payload.rev, result: 'live' } }),
  };
}
