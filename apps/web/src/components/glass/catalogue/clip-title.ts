/** An animation's own name as people read it: `Melee_1H_Slash` is "Melee 1h slash". */
export function clipTitle(name: string) {
  const words = name.replace(/[-_]+/g, ' ').replace(/\s[A-Z]/g, (letter) => letter.toLowerCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}
