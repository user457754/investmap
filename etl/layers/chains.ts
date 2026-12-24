// The grocery chains of Finland, and the name patterns that mark an unbranded shop as a kiosk or a
// fuel station's shop. Built from the brand counts of the Geofabrik Finland extract of
// 2026-12-18 (`shop=convenience` and `shop=supermarket`): every grocery chain with at least 5
// shops. A `shop=convenience` with a brand counts only when the brand is on this list.
//
// Left out on purpose:
// - fuel station shops: ABC (10 convenience shops), Neste (7), Neste K (6), Teboil (4), St1 (4),
//   Shell, Esso;
// - kiosks: R-kioski;
// - grocery chains with fewer than 5 shops: Huili (4), M-Market (3), Minimani (3; its shops are
//   `shop=supermarket` and count anyway).

export interface Chain {
  /** Finnish display name. */
  name: string;
  wikidata: string;
  /** `brand` spellings seen in the data, compared case-insensitively. */
  brands: readonly string[];
}

export const CHAINS: readonly Chain[] = [
  { name: 'K-Market', wikidata: 'Q11868562', brands: ['K-Market', 'K-market'] },
  { name: 'K-Supermarket', wikidata: 'Q5408668', brands: ['K-Supermarket'] },
  { name: 'K-Citymarket', wikidata: 'Q11868561', brands: ['K-Citymarket'] },
  { name: 'S-market', wikidata: 'Q11891613', brands: ['S-market', 'S-Market'] },
  { name: 'Prisma', wikidata: 'Q12047031', brands: ['Prisma'] },
  { name: 'Sale', wikidata: 'Q11892046', brands: ['Sale'] },
  { name: 'Alepa', wikidata: 'Q4716167', brands: ['Alepa'] },
  { name: 'Lidl', wikidata: 'Q151954', brands: ['Lidl'] },
  { name: 'HalpaHalli', wikidata: 'Q11861256', brands: ['HalpaHalli', 'Halpa-Halli'] },
  { name: 'Eurospar', wikidata: 'Q13423470', brands: ['Eurospar', 'EUROSPAR'] },
];

const byWikidata = new Map(CHAINS.map((c) => [c.wikidata, c]));
const byBrand = new Map(CHAINS.flatMap((c) => c.brands.map((b) => [b.toLowerCase(), c] as const)));

/** The chain of a shop from its `brand:wikidata` (preferred) or `brand` tag, if it is listed. */
export function chainOf(tags: Readonly<Record<string, string>>): Chain | undefined {
  const wikidata = tags['brand:wikidata'];
  if (wikidata !== undefined) {
    const chain = byWikidata.get(wikidata);
    if (chain) return chain;
  }
  const brand = tags.brand;
  return brand === undefined ? undefined : byBrand.get(brand.trim().toLowerCase());
}

// Finnish compounds such as "Lehtikioski" or "Grilli-kioski" contain these anywhere in a word.
const COMPOUND = /kioski|grilli/iu;
// Brand names that must stand as their own word, so "Kessola" is not "Esso".
const WORD = /(?:^|[^\p{L}\p{N}])(?:neste|abc|teboil|st1|shell|esso)(?:$|[^\p{L}\p{N}])/iu;

/** True when an unbranded shop's name marks it as a kiosk or a fuel station's shop. */
export function looksLikeKioskOrFuel(name: string | undefined): boolean {
  if (name === undefined) return false;
  return COMPOUND.test(name) || WORD.test(name);
}
