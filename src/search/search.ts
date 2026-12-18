// Area search over the published area index and, once loaded, the Swedish names of the search
// file. A linear scan: about 3,000 areas take a few milliseconds.

import type { AreaIndex } from '../core/area-index.ts';
import { fold, laterWordStarts } from './fold.ts';

/** How an area matched, best first. */
export const MatchKind = {
  exactCode: 0,
  codePrefix: 1,
  namePrefix: 2,
  laterWord: 3,
  municipality: 4,
} as const;
export type MatchKind = (typeof MatchKind)[keyof typeof MatchKind];

export interface Match {
  /** Position in the area index. */
  i: number;
  code: string;
  kind: MatchKind;
  /** True when the best match came from the Swedish name only. */
  sv: boolean;
}

interface FoldedName {
  text: string;
  starts: number[];
}

export interface SearchIndex {
  codes: readonly string[];
  fi: FoldedName[];
  /** Empty names where the Swedish name is the Finnish one or not loaded. */
  sv: FoldedName[];
  municipalities: string[];
}

export const SUGGESTION_LIMIT = 8;
const MIN_LETTERS = 2;

const folded = (name: string): FoldedName => {
  const text = fold(name);
  return { text, starts: laterWordStarts(text) };
};

/** Prepares the area index (and the Swedish names, when loaded) for searching. */
export function createSearchIndex(index: AreaIndex, svNames?: readonly string[]): SearchIndex {
  return {
    codes: index.codes,
    fi: index.names.map(folded),
    sv: index.codes.map((_, i) => folded(svNames?.[i] ?? '')),
    municipalities: index.municipalities.map(fold),
  };
}

function nameKind(name: FoldedName, q: string): MatchKind | null {
  if (name.text === '') return null;
  if (name.text.startsWith(q)) return MatchKind.namePrefix;
  for (const start of name.starts) {
    if (name.text.startsWith(q, start)) return MatchKind.laterWord;
  }
  return null;
}

/**
 * Areas matching `query`, best match kind first and postal code order within a kind, each area
 * once, at most `limit`. Text with a digit matches postal codes only; text of letters only needs
 * at least two characters.
 */
export function search(index: SearchIndex, query: string, limit = SUGGESTION_LIMIT): Match[] {
  const q = fold(query);
  if (q === '') return [];
  const matches: Match[] = [];
  if (/\d/.test(q)) {
    index.codes.forEach((code, i) => {
      if (code === q) matches.push({ i, code, kind: MatchKind.exactCode, sv: false });
      else if (code.startsWith(q)) matches.push({ i, code, kind: MatchKind.codePrefix, sv: false });
    });
  } else {
    if (q.length < MIN_LETTERS) return [];
    index.codes.forEach((code, i) => {
      const fi = index.fi[i];
      const sv = index.sv[i];
      const fiKind = fi ? nameKind(fi, q) : null;
      const svKind = sv ? nameKind(sv, q) : null;
      let best: { kind: MatchKind; sv: boolean } | null = null;
      if (fiKind !== null) best = { kind: fiKind, sv: false };
      if (svKind !== null && (best === null || svKind < best.kind))
        best = { kind: svKind, sv: true };
      if (best === null && index.municipalities[i]?.startsWith(q)) {
        best = { kind: MatchKind.municipality, sv: false };
      }
      if (best) matches.push({ i, code, ...best });
    });
  }
  matches.sort((a, b) => a.kind - b.kind || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return matches.slice(0, limit);
}
