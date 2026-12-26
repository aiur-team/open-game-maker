/**
 * The short codes of the app's own links: 6 characters that somebody reads out or types. Digits and consonants without
 * `l`, so nothing is mistaken for `0` or `1`, and no vowels, so that a code spells no word.
 */
export const SHORT_CODE_ALPHABET = '0123456789bcdfghjkmnpqrstvwxyz';
export const SHORT_CODE_LENGTH = 6;

const SHORT_CODE = new RegExp(`^[${SHORT_CODE_ALPHABET}]{${SHORT_CODE_LENGTH}}$`, 'u');
const OLD_ROOM_CODE = /^[0-9]{4}$/u;
/** A digit alone between two letters reads as a vowel, and three letters as a short form. */
const LOOKS_LIKE_A_WORD = /[a-z][0-9][a-z]|[a-z]{3}/u;

/** Without spaces and dashes, in small letters, and with the digits that somebody typed as the letters like them. */
const plain = (typed: string): string =>
  typed
    .replace(/[\s\p{Pd}]+/gu, '')
    .toLowerCase()
    .replaceAll('o', '0')
    .replace(/[il]/gu, '1');

/** The code that somebody typed, or nothing when it cannot be one. */
export function readShortCode(typed: string): string | undefined {
  const code = plain(typed);
  return SHORT_CODE.test(code) ? code : undefined;
}

/** A room's code. Rooms that were shared before the short codes have four digits. */
export function readRoomCode(typed: string): string | undefined {
  const code = plain(typed);
  return SHORT_CODE.test(code) || OLD_ROOM_CODE.test(code) ? code : undefined;
}

/** Whether a drawn code may be handed out: letters and digits, and nothing that reads as a word. */
export function isFitShortCode(code: string): boolean {
  return SHORT_CODE.test(code) && /[0-9]/u.test(code) && /[a-z]/u.test(code) && !LOOKS_LIKE_A_WORD.test(code);
}
