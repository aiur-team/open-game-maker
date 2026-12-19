// A spoken question asks for an answer, not a change, so it never opens an edit job (#3432: "What is the goal of
// this game?" as the first words of an edit call filed work). A polite request ("can you make the jump higher?") is
// still a change. The check is lexical on purpose: it runs before admission on every opening turn and must not
// depend on a model being reachable. A request it misreads as a question only waits for the creator's next turn.
const ASKS =
  /^(what|what's|why|how|how's|when|where|where's|who|who's|whose|which|is|are|was|were|am|does|do|did|has|have|had|isn't|aren't|doesn't|don't|didn't)\b/iu;
const POLITE = /^(?:please\b|(?:can|could|would|will) (?:you|we)\b)\s*(.*)$/iu;
const ASKING_VERB = /^(tell|explain|describe|remind|say|show me what|show me how|help me understand)\b/iu;
const FILLER = /^(?:(?:hey|hi|ok|okay|so|um|uh|and|well|alright),?\s+)+/iu;

export function isSpokenQuestion(text: string): boolean {
  const words = text.trim().replace(FILLER, '');
  const polite = POLITE.exec(words);
  if (polite) return ASKING_VERB.test(polite[1]!.trim());
  return ASKS.test(words) || words.endsWith('?');
}
