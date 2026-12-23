// The voice reads anything in square brackets as direction, in any words, and an interruption can cut one short.
// [redacted] is the voice package's mask for a secret.
const VOICE_DIRECTION = /\[(?!redacted\])[^[\]]*\]*/g;

/**
 * The words of a spoken reply: nothing when only punctuation is left. Its live caption and its saved chat line both use
 * this, because the chat matches them by text.
 */
export function withoutVoiceDirections(reply: string): string {
  return reply
    .replace(VOICE_DIRECTION, ' ')
    .replace(/(\s) +/g, '$1')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/^[\s\p{P}]+$/u, '')
    .trim();
}
