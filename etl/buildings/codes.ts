// The Ryhti code lists the building figures use. Ryhti writes each code as a full URI, for example
// `http://uri.suomi.fi/codelist/rytj/avoin_rakennusluokitus/code/05`. A value is parsed by its
// list's URI prefix; a value with another prefix fails the run, so a change in how Ryhti writes
// its codes is noticed instead of silently counting nothing.

export const CODE_LISTS = {
  /** Open building classification: the building's main purpose. */
  mainPurpose: 'http://uri.suomi.fi/codelist/rytj/avoin_rakennusluokitus/code/',
  /** Main heating energy source. */
  heatingSource: 'http://uri.suomi.fi/codelist/rytj/lammitysenergianlahde/code/',
  /** The building's life cycle state. */
  lifeCycle: 'http://uri.suomi.fi/codelist/rakrek/rakelinvaih/code/',
  /** The kind of construction action in a permit. */
  constructionAction: 'http://uri.suomi.fi/codelist/rytj/Rakentamistoimenpide/code/',
  /** The state of a permit's construction action. */
  constructionStatus: 'http://uri.suomi.fi/codelist/rytj/rakkohteen-toimenpiteen-tila/code/',
} as const;

export type CodeList = keyof typeof CODE_LISTS;

/** Pientalo (05) and Kerrostalo (06): the residential classes. */
export const RESIDENTIAL_PURPOSES: ReadonlySet<string> = new Set(['05', '06']);
/** Unusable (04), destroyed (05), demolished (06), merged or split (07): not in the stock. */
export const LEFT_OUT_LIFE_CYCLES: ReadonlySet<string> = new Set(['04', '05', '06', '07']);
/** Kauko- tai aluelämpö. */
export const DISTRICT_HEATING = '01';
/** Uudisrakentaminen. */
export const NEW_BUILDING = '01';
/** Planned (1) and started (2) construction. */
export const PLANNED = '1';
export const STARTED = '2';

/** The full URI of `code` in `list`. */
export function codeUri(list: CodeList, code: string): string {
  return `${CODE_LISTS[list]}${code}`;
}

/**
 * The code of a URI value of `list`: `05` for `…/avoin_rakennusluokitus/code/05`. An empty value
 * is null (not given). A value with another prefix, or with no code after the prefix, fails and
 * names the list, the value and `where`.
 */
export function parseCode(
  list: CodeList,
  value: string | null | undefined,
  where: string,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  const prefix = CODE_LISTS[list];
  const code = value.startsWith(prefix) ? value.slice(prefix.length) : '';
  if (!/^[0-9A-Za-z]+$/.test(code)) {
    throw new Error(
      `${where}: unexpected ${list} value ${JSON.stringify(value)}, expected ${prefix}<code>`,
    );
  }
  return code;
}
