// The published area index: every postal code area's code, Finnish name and Finnish municipality
// name as parallel arrays in postal code order. Written by the data build, read by the app.

import { isPostalCode, type PostalCode } from './postal-code.ts';

export interface AreaIndex {
  /** Year of the postal code area division. */
  vintage: number;
  codes: string[];
  names: string[];
  municipalities: string[];
}

export interface Area {
  code: PostalCode;
  name: string;
  municipality: string;
}

export type AreaLookup = (code: unknown) => Area | undefined;

/** Builds a lookup by postal code. Unknown or invalid codes give `undefined`. */
export function createAreaLookup(index: AreaIndex): AreaLookup {
  const { codes, names, municipalities } = index;
  if (names.length !== codes.length || municipalities.length !== codes.length) {
    throw new Error('area index: codes, names and municipalities differ in length');
  }
  const byCode = new Map<string, number>();
  codes.forEach((code, i) => byCode.set(code, i));
  return (code) => {
    if (!isPostalCode(code)) return undefined;
    const i = byCode.get(code);
    if (i === undefined) return undefined;
    return { code, name: names[i] ?? '', municipality: municipalities[i] ?? '' };
  };
}
