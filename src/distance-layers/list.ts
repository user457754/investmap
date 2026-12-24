// The list of a layer's places in the map view, the text alternative to its dots: one entry per
// place (a place can be in several tiles), in Finnish alphabetical order, at most LIST_LIMIT.
// Pure, so it can be tested without a map.

export const LIST_LIMIT = 50;

export interface PlaceEntry {
  /** The place's id within its layer; `<type>/<id>` for an OpenStreetMap shop. */
  key: string;
  title: string;
  /** The second line (a shop's chain), or null. */
  detail: string | null;
  /** Where the place comes from (`ptv`, `osm`), or null when its layer has one source. */
  source: string | null;
  lon: number;
  lat: number;
}

/** A rendered place feature as MapLibre returns it: properties and a point geometry. */
export interface PlaceFeatureLike {
  properties: Record<string, unknown> | null;
  geometry: { type: string; coordinates?: unknown };
}

/** Which properties make the id, the title and the second line, and the title of a place without one. */
export interface PlaceFields {
  idField: string;
  titleField: string;
  detailField?: string | undefined;
  unnamed: string;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** The entry of one feature, or null when it is not a valid place point. */
export function placeEntry(feature: PlaceFeatureLike, fields: PlaceFields): PlaceEntry | null {
  const p = feature.properties ?? {};
  const coords = feature.geometry.coordinates;
  if (feature.geometry.type !== 'Point' || !Array.isArray(coords)) return null;
  const [lon, lat] = coords as unknown[];
  if (typeof lon !== 'number' || typeof lat !== 'number') return null;
  const type = typeof p['type'] === 'string' ? p['type'] : 'node';
  const id = p[fields.idField];
  if (typeof id !== 'number' && typeof id !== 'string') return null;
  return {
    key: `${type}/${String(id)}`,
    title: text(p[fields.titleField]) ?? fields.unnamed,
    detail: fields.detailField ? text(p[fields.detailField]) : null,
    source: text(p['source']),
    lon,
    lat,
  };
}

const collator = new Intl.Collator('fi', { sensitivity: 'base', numeric: true });

/** The places of the features once each, sorted by title and detail; `total` counts them all. */
export function placeList(
  features: readonly PlaceFeatureLike[],
  fields: PlaceFields,
  limit = LIST_LIMIT,
): { total: number; places: PlaceEntry[] } {
  const byKey = new Map<string, PlaceEntry>();
  for (const f of features) {
    const entry = placeEntry(f, fields);
    if (entry && !byKey.has(entry.key)) byKey.set(entry.key, entry);
  }
  const all = [...byKey.values()].sort(
    (a, b) =>
      collator.compare(a.title, b.title) ||
      collator.compare(a.detail ?? '', b.detail ?? '') ||
      a.key.localeCompare(b.key),
  );
  return { total: all.length, places: all.slice(0, limit) };
}
