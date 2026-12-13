// PC-Axis (.px) parser: bytes in, dimensions and cells out. Pure: no I/O.
//
// Reads a complete .px file:
// - decodes it with the code page named by CODEPAGE (default iso-8859-1) and drops a byte order mark;
// - keeps only the default language (keywords written KEYWORD[xx] are ignored);
// - returns the dimensions in STUB then HEADING order with labels, trimmed codes, variable code
//   and time flag;
// - returns every data cell as a value and a state, where source markers become explicit states
//   and an unknown marker or a wrong cell count rejects the file.

/** Cell state codes. `coarse` belongs to the published data format; the parser never produces it. */
export const CellState = { ok: 0, coarse: 1, suppressed: 2, missing: 3 } as const;
export type CellState = (typeof CellState)[keyof typeof CellState];

/** Source markers and the state each one becomes. Any other marker is an error. */
export const MARKERS: ReadonlyMap<string, CellState> = new Map([
  ['...', CellState.suppressed],
  ['.', CellState.missing],
  ['..', CellState.missing],
]);

/** Code pages the parser accepts, as written in CODEPAGE (compared case-insensitively). */
export const CODEPAGES: readonly string[] = ['utf-8', 'iso-8859-1', 'iso-8859-15', 'windows-1252'];

/** The PC-Axis default when a file has no CODEPAGE keyword. */
export const DEFAULT_CODEPAGE = 'iso-8859-1';

export interface PxDimension {
  /** Variable name in the default language, e.g. `Postinumero`. */
  name: string;
  /** VALUES: the labels in the default language. */
  labels: string[];
  /** CODES trimmed of surrounding whitespace; the trimmed labels when the file has no CODES. */
  codes: string[];
  /** VARIABLECODE, e.g. `postinumeroalue_4_20220101`; absent when the file has none. */
  variableCode?: string;
  /** True when the dimension has a TIMEVAL keyword. */
  isTime: boolean;
}

export interface PxTable {
  /** The code page the file was decoded with, lower case. */
  codepage: string;
  /** Default-language keywords without a subkey, e.g. `TABLEID` -> `["13mu"]`. */
  meta: Map<string, string[]>;
  /** Default-language keywords with a subkey, keyed like `VALUES("Vuosi")`. */
  sub: Map<string, string[]>;
  /** Dimensions in data order: STUB then HEADING. */
  dims: PxDimension[];
  /** One value per cell; NaN for cells that are not `ok`. */
  values: Float64Array;
  /** One CellState per cell. */
  states: Uint8Array;
}

export interface PxCell {
  /** Index into each dimension, in `dims` order. */
  index: number[];
  value: number;
  state: CellState;
}

export function parsePx(bytes: Uint8Array): PxTable {
  const { text, codepage } = decodePx(bytes);
  const { meta, sub, dataStart } = parseHeader(text);
  const dims = buildDims(meta, sub);
  const expected = dims.reduce((n, d) => n * d.labels.length, 1);
  const { values, states } = parseData(text, dataStart, expected);
  return { codepage, meta, sub, dims, values, states };
}

/** Every cell with its coordinates, in data order (the last dimension changes fastest). */
export function* cells(table: PxTable): Generator<PxCell> {
  const sizes = table.dims.map((d) => d.labels.length);
  const index = sizes.map(() => 0);
  for (let n = 0; n < table.states.length; n++) {
    yield {
      index: [...index],
      value: table.values[n] ?? NaN,
      state: (table.states[n] ?? CellState.missing) as CellState,
    };
    for (let k = sizes.length - 1; k >= 0; k--) {
      const next = (index[k] ?? 0) + 1;
      if (next < (sizes[k] ?? 0)) {
        index[k] = next;
        break;
      }
      index[k] = 0;
    }
  }
}

// --- Decoding -------------------------------------------------------------------------------

const UTF8_BOM = [0xef, 0xbb, 0xbf];

export function decodePx(bytes: Uint8Array): { text: string; codepage: string } {
  const hasBom = UTF8_BOM.every((b, i) => bytes[i] === b);
  const body = hasBom ? bytes.subarray(UTF8_BOM.length) : bytes;
  // CODEPAGE is ASCII and near the top, so it can be read before the real decoding.
  const head = new TextDecoder('latin1').decode(body.subarray(0, 8192));
  const m = /(?:^|[;\n])\s*CODEPAGE\s*=\s*"([^"]*)"/.exec(head);
  const codepage = (m?.[1] ?? DEFAULT_CODEPAGE).trim().toLowerCase();
  if (!CODEPAGES.includes(codepage)) {
    throw new Error(
      `CODEPAGE: unsupported code page "${m?.[1]}" (accepted: ${CODEPAGES.join(', ')})`,
    );
  }
  let text = new TextDecoder(codepage, { fatal: codepage === 'utf-8' }).decode(body);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { text, codepage };
}

// --- Header ---------------------------------------------------------------------------------

const KEY_RE = /^([A-Za-z0-9_-]+)(?:\[([A-Za-z-]+)\])?(?:\((.*)\))?$/s;

/** Parse `;`-terminated header statements up to `DATA=`. */
function parseHeader(text: string): {
  meta: Map<string, string[]>;
  sub: Map<string, string[]>;
  dataStart: number;
} {
  const meta = new Map<string, string[]>();
  const sub = new Map<string, string[]>();
  let start = 0;
  let inQuote = false;
  let depth = 0;
  let eq = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuote = !inQuote;
    } else if (inQuote) {
      continue;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
    } else if (ch === '=' && depth === 0 && eq < 0) {
      eq = i;
      if (text.slice(start, i).trim() === 'DATA') return { meta, sub, dataStart: i + 1 };
    } else if (ch === ';') {
      const statement = text.slice(start, i);
      if (statement.trim() !== '') {
        if (eq < 0) throw new Error(`header: no "=" in statement: ${snippet(statement)}`);
        addStatement(meta, sub, text.slice(start, eq).trim(), text.slice(eq + 1, i));
      }
      start = i + 1;
      depth = 0;
      eq = -1;
    }
  }
  throw new Error(inQuote ? 'header: unterminated quoted string' : 'header: no DATA keyword');
}

function addStatement(
  meta: Map<string, string[]>,
  sub: Map<string, string[]>,
  rawKey: string,
  rawValue: string,
): void {
  const m = KEY_RE.exec(rawKey);
  if (!m?.[1]) throw new Error(`header: cannot read keyword: ${snippet(rawKey)}`);
  const [, key, lang, subkey] = m;
  if (lang !== undefined) return; // another language: only the default language is kept
  const value = parseList(rawValue, key);
  if (subkey === undefined) {
    meta.set(key, value);
  } else {
    sub.set(subKey(key, parseList(subkey, key)), value);
  }
}

/** The `sub` map key of a keyword with a subkey, e.g. `VALUES("Vuosi")`. */
export function subKey(keyword: string, subkeys: string[]): string {
  return `${keyword}(${subkeys.map((s) => `"${s}"`).join(',')})`;
}

/**
 * A keyword value: a comma-separated list of quoted strings or bare tokens. Adjacent quoted
 * strings (the format's way of continuing a string on the next line) are joined.
 */
function parseList(raw: string, keyword: string): string[] {
  const items: string[] = [];
  let i = 0;
  const skipSpace = (): void => {
    while (i < raw.length && /\s/.test(raw[i] ?? '')) i++;
  };
  skipSpace();
  if (i >= raw.length) return items;
  for (;;) {
    skipSpace();
    if (raw[i] === '"') {
      let item = '';
      while (raw[i] === '"') {
        const end = raw.indexOf('"', i + 1);
        if (end < 0) throw new Error(`${keyword}: unterminated quoted string`);
        item += raw.slice(i + 1, end);
        i = end + 1;
        skipSpace();
      }
      items.push(item);
    } else {
      const begin = i;
      let depth = 0;
      let inQuote = false;
      for (; i < raw.length; i++) {
        const ch = raw[i];
        if (ch === '"') inQuote = !inQuote;
        else if (!inQuote && ch === '(') depth++;
        else if (!inQuote && ch === ')') depth--;
        else if (!inQuote && depth === 0 && ch === ',') break;
      }
      items.push(raw.slice(begin, i).trim());
    }
    skipSpace();
    if (i >= raw.length) return items;
    if (raw[i] !== ',') throw new Error(`${keyword}: unexpected text: ${snippet(raw.slice(i))}`);
    i++;
  }
}

function buildDims(meta: Map<string, string[]>, sub: Map<string, string[]>): PxDimension[] {
  const names = [...(meta.get('STUB') ?? []), ...(meta.get('HEADING') ?? [])];
  if (names.length === 0) throw new Error('header: no STUB or HEADING');
  if (new Set(names).size !== names.length) {
    throw new Error(`header: a dimension is named twice in STUB/HEADING: ${names.join(', ')}`);
  }
  return names.map((name) => {
    const labels = sub.get(subKey('VALUES', [name]));
    if (!labels || labels.length === 0) throw new Error(`VALUES("${name}"): missing`);
    const codes = (sub.get(subKey('CODES', [name])) ?? labels).map((c) => c.trim());
    if (codes.length !== labels.length) {
      throw new Error(
        `CODES("${name}"): ${codes.length} codes for ${labels.length} values in VALUES("${name}")`,
      );
    }
    const variableCode = sub.get(subKey('VARIABLECODE', [name]))?.[0]?.trim();
    const dim: PxDimension = {
      name,
      labels,
      codes,
      isTime: sub.has(subKey('TIMEVAL', [name])),
    };
    if (variableCode !== undefined) dim.variableCode = variableCode;
    return dim;
  });
}

// --- Data -----------------------------------------------------------------------------------

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/** Tokenise the data section in place: no array of token strings is built. */
function parseData(
  text: string,
  start: number,
  expected: number,
): { values: Float64Array; states: Uint8Array } {
  const values = new Float64Array(expected);
  const states = new Uint8Array(expected);
  let n = 0;
  let i = start;
  let terminated = false;
  const len = text.length;
  while (i < len) {
    const c = text.charCodeAt(i);
    // space, tab, CR, LF and comma separate cells
    if (c === 0x20 || c === 0x09 || c === 0x0d || c === 0x0a || c === 0x2c) {
      i++;
      continue;
    }
    if (c === 0x3b) {
      terminated = true;
      break;
    }
    let token: string;
    let quoted: boolean;
    if (c === 0x22) {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw new Error(`DATA: unterminated marker at cell ${n + 1}`);
      token = text.slice(i + 1, end);
      quoted = true;
      i = end + 1;
    } else {
      const begin = i;
      while (i < len) {
        const d = text.charCodeAt(i);
        if (d === 0x20 || d === 0x09 || d === 0x0d || d === 0x0a || d === 0x2c || d === 0x3b) {
          break;
        }
        if (d === 0x22) break;
        i++;
      }
      token = text.slice(begin, i);
      quoted = false;
    }
    if (n >= expected) {
      throw new Error(
        `DATA: more cells than the product of the dimension sizes (${expected}); extra cell ${n + 1}`,
      );
    }
    if (quoted) {
      const state = MARKERS.get(token);
      if (state === undefined) throw new Error(`DATA: unknown marker "${token}" at cell ${n + 1}`);
      values[n] = NaN;
      states[n] = state;
    } else {
      if (!NUMBER_RE.test(token))
        throw new Error(`DATA: "${token}" at cell ${n + 1} is not a number`);
      values[n] = Number(token);
      states[n] = CellState.ok;
    }
    n++;
  }
  if (n !== expected) {
    throw new Error(
      `DATA: ${n} cells, but the dimension sizes multiply to ${expected}; the file is incomplete or malformed`,
    );
  }
  if (!terminated) throw new Error('DATA: missing the closing ";"');
  return { values, states };
}

function snippet(s: string): string {
  const one = s.trim().replace(/\s+/g, ' ');
  return one.length > 80 ? `${one.slice(0, 80)}…` : one;
}
