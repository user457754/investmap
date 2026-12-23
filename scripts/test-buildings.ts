// Test helpers: a building bundle for two areas and its release as data/buildings.lock.json names
// it, served by a fake fetch.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { BUILDINGS_LOCK, bundleAssetName, type BuildingsLock } from '../etl/buildings/lock.ts';
import { buildingSeries, type BuildingSeriesSpec } from '../etl/buildings/series.ts';
import { encodeBundle, type Bundle } from '../etl/normalise/bundle.ts';
import { summarise } from '../etl/normalise/lock.ts';
import { CellState } from '../etl/px/parse-px.ts';

export const BUILDING_AREAS = ['00100', '40100'];
const REPO_BASE = 'https://github.com/o/r/releases/download';

/** The real definitions, with coverage that two areas can meet. */
export const twoAreas = (snapshotYear: number): readonly BuildingSeriesSpec[] =>
  buildingSeries(snapshotYear).map((spec) => ({ ...spec, coverage: [1, 2] as const }));

export function buildingBundleOf(
  options: { vintage?: number; value?: number; rename?: string } = {},
): Bundle {
  const series = buildingSeries(2026).map((spec, i) => {
    const periods = spec.periods === 'snapshot' ? ['2026'] : ['2024', '2025'];
    const value = spec.unit === 'year' ? (options.value ?? 1990) : 50;
    const values = periods.flatMap(() => [value, value]);
    return {
      id: i === 0 && options.rename !== undefined ? options.rename : spec.id,
      unit: spec.unit,
      table: 'ryhti',
      periods,
      values: Float64Array.from(values),
      states: Uint8Array.from(values.map(() => CellState.ok)),
    };
  });
  return { vintage: options.vintage ?? 2026, areas: BUILDING_AREAS, series };
}

/**
 * A project root whose data/buildings.lock.json names `bundle`, and a fetch serving its release.
 * `served` replaces the bytes served for the bundle, as a tampered release would.
 */
export function buildingRelease(
  root: string,
  bundle: Bundle,
  options: { lockVintage?: number; served?: Buffer } = {},
) {
  mkdirSync(join(root, 'data'), { recursive: true });
  const encoded = encodeBundle(bundle);
  const tag = `buildings-2026-12-23-${encoded.contentSha256.slice(0, 8)}`;
  const files: Record<string, Buffer> = {
    [bundleAssetName(encoded.contentSha256)]: encoded.gz,
    'permits.geojson.gz': Buffer.from('permits'),
    'summary.json': Buffer.from('{}'),
  };
  const lock: BuildingsLock = {
    tag,
    package: {
      url: 'https://ryhti.test/open_building.csv.gz',
      lastModified: 'Wed, 23 Dec 2026 05:01:38 GMT',
      bytes: 1000,
      sha256: 'a'.repeat(64),
    },
    permits: { url: 'https://ryhti.test/items', filter: 'x', features: 10 },
    vintage: options.lockVintage ?? bundle.vintage,
    contentSha256: encoded.contentSha256,
    assets: Object.entries(files).map(([name, bytes]) => ({
      name,
      url: `${REPO_BASE}/${tag}/${name}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
    })),
    series: bundle.series.map((s, i) =>
      summarise(s, BUILDING_AREAS.length, encoded.seriesSha256[i] ?? ''),
    ),
  };
  writeFileSync(join(root, BUILDINGS_LOCK), JSON.stringify(lock));
  const calls: string[] = [];
  const doFetch: typeof fetch = (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    const name = url.slice(`${REPO_BASE}/${tag}/`.length);
    const bytes =
      name === bundleAssetName(encoded.contentSha256)
        ? (options.served ?? files[name])
        : files[name];
    return Promise.resolve(
      bytes === undefined ? new Response('', { status: 404 }) : new Response(bytes),
    );
  };
  return { lock, doFetch, calls };
}
