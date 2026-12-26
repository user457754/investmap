// What the search box suggests in the "Kunnat" tab: municipalities, by their own name, or by a
// postal code or place name that belongs to them. Each is suggested once, with its best match. The
// postal code areas are loaded with the first search, since the tab itself does not need them.

import type { AreaIndex } from '../core/area-index.ts';
import type { SearchData } from '../core/data-manifest.ts';
import {
  SUGGESTION_LIMIT,
  createSearchIndex,
  search,
  type MatchKind,
  type SearchIndex,
} from './search.ts';
import type { Bbox, SearchSource, Suggestion } from './sources.ts';

interface Found {
  kind: MatchKind;
  /** The postal code area that matched; undefined for the municipality's own name. */
  area?: { code: string; name: string };
  j: number;
}

export function municipalitySource(
  kunta: AreaIndex,
  loadPostal: () => Promise<AreaIndex>,
  loadNames: () => Promise<SearchData>,
): SearchSource {
  // Only the names: a municipality's number is not a postal code.
  const own = createSearchIndex({ ...kunta, municipalities: [] });
  const byName = new Map(kunta.names.map((name, j) => [name, j]));
  let postal: AreaIndex | null = null;
  let places: SearchIndex | null = null;
  let data: SearchData | null = null;

  /** Every match, a municipality's own name before a place's of the same kind. */
  function matches(text: string): Found[] {
    const found: Found[] = /\d/.test(text)
      ? []
      : search(own, text, Infinity).map((m) => ({ kind: m.kind, j: m.i }));
    if (postal && places) {
      for (const m of search(places, text, Infinity)) {
        const j = byName.get(postal.municipalities[m.i] ?? '');
        if (j === undefined) continue;
        found.push({ kind: m.kind, area: { code: m.code, name: postal.names[m.i] ?? '' }, j });
      }
    }
    // A stable sort: within a kind, own names stay before places, each in code order.
    return found.sort((a, b) => a.kind - b.kind);
  }

  return {
    find(text) {
      const seen = new Set<number>();
      const out: Suggestion[] = [];
      for (const { area, j } of matches(text)) {
        if (seen.has(j) || out.length === SUGGESTION_LIMIT) continue;
        seen.add(j);
        const name = kunta.names[j] ?? '';
        out.push({
          code: kunta.codes[j] ?? '',
          label: name,
          ...(area ? { detail: `${area.code} ${area.name}` } : {}),
          text: name,
        });
      }
      return out;
    },
    async load() {
      postal ??= await loadPostal();
      places ??= createSearchIndex(postal);
      if (data) return;
      data = await loadNames();
      places = createSearchIndex(postal, data.sv);
    },
    /** The union of the boxes of the municipality's postal code areas, which make it up. */
    box(code) {
      const name = kunta.names[kunta.codes.indexOf(code)];
      let box: Bbox | null = null;
      postal?.municipalities.forEach((m, i) => {
        const b = data?.bbox[i];
        if (m !== name || !b) return;
        box = box
          ? [
              Math.min(box[0], b[0]),
              Math.min(box[1], b[1]),
              Math.max(box[2], b[2]),
              Math.max(box[3], b[3]),
            ]
          : [...b];
      });
      return box;
    },
  };
}
