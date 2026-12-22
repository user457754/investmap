// The published area index: every postal code area's code, Finnish name and Finnish municipality
// name as parallel arrays in postal code order. Written by the data build, read by the app.

import { isPostalCode } from './postal-code.ts';

export interface AreaIndex {
  /** Year of the postal code area division. */
  vintage: number;
  codes: string[];
  names: string[];
  municipalities: string[];
}

export interface Area {
  /** A postal code, or a municipality code at the Kunta level. */
  code: string;
  name: string;
  municipality: string;
}

export type AreaLookup = (code: unknown) => Area | undefined;

/** Builds a lookup by postal code. Unknown or invalid codes give `undefined`. */
/** `isCode` tells a valid code of the index's level; postal codes by default. */
export function createAreaLookup(
  index: AreaIndex,
  isCode: (code: unknown) => boolean = isPostalCode,
): AreaLookup {
  const { codes, names, municipalities } = index;
  if (names.length !== codes.length || municipalities.length !== codes.length) {
    throw new Error('area index: codes, names and municipalities differ in length');
  }
  const byCode = new Map<string, number>();
  codes.forEach((code, i) => byCode.set(code, i));
  return (code) => {
    if (typeof code !== 'string' || !isCode(code)) return undefined;
    const i = byCode.get(code);
    if (i === undefined) return undefined;
    return { code, name: names[i] ?? '', municipality: municipalities[i] ?? '' };
  };
}
