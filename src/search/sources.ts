// What the search box suggests in the "Postinumeroalueet" tab: postal code areas. The
// municipalities of the "Kunnat" tab are in municipalities.ts, loaded with that tab.

import type { AreaIndex } from '../core/area-index.ts';
import type { SearchData } from '../core/data-manifest.ts';
import { createSearchIndex, search } from './search.ts';

export type Bbox = [number, number, number, number];

export interface Suggestion {
  /** The area that is chosen with it. */
  code: string;
  label: string;
  /** A second line, e.g. the Swedish name that matched, with its language. */
  detail?: string;
  lang?: string;
  /** The text of the box once it is chosen. */
  text: string;
}

export interface SearchSource {
  /** The suggestions for a text, best first; matched again when `load` is done. */
  find(text: string): Suggestion[];
  /** Loads what the first suggestions do without; rejects when it cannot, and may be tried again. */
  load(): Promise<void>;
  /** The box of an area, when it is known. */
  box(code: string): Bbox | null;
}

/** Postal code areas by code, name and municipality, and once loaded by Swedish name. */
export function postalSource(index: AreaIndex, loadNames: () => Promise<SearchData>): SearchSource {
  let data: SearchData | null = null;
  let searchIndex = createSearchIndex(index);
  return {
    find: (text) =>
      search(searchIndex, text).map((m) => {
        const name = index.names[m.i] ?? '';
        const sv = m.sv ? data?.sv[m.i] : undefined;
        return {
          code: m.code,
          label: `${m.code} ${name}, ${index.municipalities[m.i] ?? ''}`,
          ...(sv ? { detail: sv, lang: 'sv' } : {}),
          text: `${m.code} ${name}`,
        };
      }),
    async load() {
      if (data) return;
      data = await loadNames();
      searchIndex = createSearchIndex(index, data.sv);
    },
    box: (code) => data?.bbox[index.codes.indexOf(code)] ?? null,
  };
}
