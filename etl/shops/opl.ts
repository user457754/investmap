// Reader for osmium's OPL text format: one OpenStreetMap object per line, fields separated by
// spaces, each field a one-letter key followed by its value. Used fields:
//   n|w|r<id>   the object type and id
//   T<tags>     `key=value` pairs separated by `,`
//   x<lon> y<lat>  node coordinates
//   N<refs>     way node references, `n1,n2,…`
//   M<members>  relation members, `w12@outer,n3@,…`
// Characters with a meaning in the format (space, `,`, `=`, `@`, `%` and others) are written as
// `%<hex code point>%`.

export type OplType = 'n' | 'w' | 'r';

export interface OplMember {
  type: OplType;
  id: number;
  role: string;
}

export interface OplObject {
  type: OplType;
  id: number;
  tags: Record<string, string>;
  /** Nodes only. */
  lon?: number;
  lat?: number;
  /** Ways only. */
  refs?: number[];
  /** Relations only. */
  members?: OplMember[];
}

export function unescapeOpl(text: string): string {
  if (!text.includes('%')) return text;
  return text.replace(/%([0-9a-fA-F]+)%/g, (_, hex: string) =>
    String.fromCodePoint(Number.parseInt(hex, 16)),
  );
}

export function parseTags(field: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (field === '') return tags;
  for (const pair of field.split(',')) {
    const i = pair.indexOf('=');
    if (i < 0) throw new Error(`OPL tag without "=": ${pair}`);
    tags[unescapeOpl(pair.slice(0, i))] = unescapeOpl(pair.slice(i + 1));
  }
  return tags;
}

function parseRefs(field: string): number[] {
  if (field === '') return [];
  return field.split(',').map((ref) => {
    if (ref[0] !== 'n') throw new Error(`OPL way reference is not a node: ${ref}`);
    return Number(ref.slice(1));
  });
}

function parseMembers(field: string): OplMember[] {
  if (field === '') return [];
  return field.split(',').map((member) => {
    const type = member[0];
    if (type !== 'n' && type !== 'w' && type !== 'r') {
      throw new Error(`OPL member of unknown type: ${member}`);
    }
    const at = member.indexOf('@');
    if (at < 0) throw new Error(`OPL member without "@": ${member}`);
    return { type, id: Number(member.slice(1, at)), role: unescapeOpl(member.slice(at + 1)) };
  });
}

/** One OPL line; throws, quoting the line, on a malformed one. */
export function parseOplLine(line: string): OplObject {
  const fields = line.split(' ');
  const head = fields[0] ?? '';
  const type = head[0];
  if (type !== 'n' && type !== 'w' && type !== 'r')
    throw new Error(`OPL line: ${line.slice(0, 80)}`);
  const id = Number(head.slice(1));
  if (!Number.isSafeInteger(id)) throw new Error(`OPL id: ${line.slice(0, 80)}`);
  const object: OplObject = { type, id, tags: {} };
  for (let i = 1; i < fields.length; i++) {
    const field = fields[i]!;
    const value = field.slice(1);
    switch (field[0]) {
      case 'T':
        object.tags = parseTags(value);
        break;
      case 'x':
        object.lon = value === '' ? Number.NaN : Number(value);
        break;
      case 'y':
        object.lat = value === '' ? Number.NaN : Number(value);
        break;
      case 'N':
        object.refs = parseRefs(value);
        break;
      case 'M':
        object.members = parseMembers(value);
        break;
      default:
        break;
    }
  }
  if (type === 'n' && (!Number.isFinite(object.lon) || !Number.isFinite(object.lat))) {
    throw new Error(`OPL node without coordinates: ${line.slice(0, 80)}`);
  }
  return object;
}
