// Text folding for search: the typed text and the data are compared after folding, so case,
// extra spaces and the difference between ä and a, ö and o, å and a (or é and e) do not matter.

/** Folds text for matching: no accents, lower case, single spaces, trimmed. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Offsets in a folded name where a word after the first starts: after a space or a hyphen.
 * `helsinki keskusta - etu-toolo` gives the offsets of `keskusta`, `etu` and `toolo`.
 */
export function laterWordStarts(folded: string): number[] {
  const starts: number[] = [];
  for (let i = 1; i < folded.length; i++) {
    const before = folded[i - 1];
    const here = folded[i];
    if ((before === ' ' || before === '-') && here !== ' ' && here !== '-') starts.push(i);
  }
  return starts;
}
