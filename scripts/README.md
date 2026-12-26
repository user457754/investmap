# scripts/

Project tooling run through npm scripts, not part of the ETL or the app.

- `test.ts` – runs every `*.test.ts` under `etl/`, `scripts/` and `src/` with the Node test runner, and fails when it finds none (`npm test`).
- `build-data.ts` – run by `npm run build` after `vite build`. Checks the geometry, statistics and building assets against their lock files, runs the data tests on the statistics and the building figures, and writes the published map data into `dist/` (below).
- `derive.ts` – calculates the derived figures (below) from the checked statistics bundle and runs their data tests; used by `build-data.ts`.
- `search-data.ts` – makes the search file (Swedish names and bounding boxes of the areas); used by `build-data.ts`.
- `value-files.ts` – writes the value, reference and percentile files of the map metrics; used by `build-data.ts`.
- `kunta-files.ts`, `kunta-tiles.ts` – write the Kunta level's municipality index, value files and tiles; used by `build-data.ts`.
- `check-sizes.ts` – checks `dist/` against the size budgets and hosting limits (`npm run check:sizes`).
- `headers.ts`, `csp.ts` – the security headers of the site and of the local preview server.

## Inputs

The build reads only published releases, each named by a lock file in `data/` and checked against
its size and SHA-256:

- `data/geometry.lock.json` – the postal code areas.
- `data/stats.lock.json` – the statistics bundle.
- `data/buildings.lock.json` (optional) – the building bundle: figures of the building stock and
  building permits per postal code area, made by `npm run etl:buildings`. Its areas must be of the
  geometry's year, and it must pass its own checks. Its series join the statistics before the map
  files are made, so the ones that `src/core/map-metrics.ts` names get the same files as any other
  series, in `data/m/`, `data/r/` and `data/p/`, and `data/sources.<hash>.json` names the release.
  It adds no tiles. Without the lock file the build succeeds without these figures.
- `data/layers.lock.json` (optional) – the distance layers: grocery shops, schools, daycares,
  railway stations, metro stations, tram stops and bus stops, with their distance zones. A layer
  the release lacks is left out. The railway, metro and tram layers share one tile set.

## Published map data

All file names except the manifest contain the start of the SHA-256 of their content, so they are
served with immutable caching.

- `t/<hash>/{z}/{x}/{y}.pbf` – postal code area tiles, layer `pno`, zoom 4–10. Each feature's id is
  its postal code as a number.
- `data/t-kunta-<hash>/{z}/{x}/{y}.pbf` – municipality tiles, layer `kunta`, zoom 4–10, built
  only when the statistics release has municipality series. Each municipality is the union of the
  postal code areas with its municipality code, merged with `ogr2ogr` (GDAL with SpatiaLite) and
  then simplified and tiled like the postal code areas; each feature's id is its municipality code
  as a number. The build fails unless there is exactly one polygon or multipolygon per entry of
  the municipality index, each within 0.1 % of the area of its postal code areas.
- `data/kunta.<hash>.json` – the municipality index: `{ "vintage", "codes", "names" }`, codes and
  Finnish names in code order.
- `data/km/<series>-<period>.<hash>.json` – the values of one municipality series and period, in
  municipality index order, in the same format and with the same states as `data/m/`.
- `data/areas.<hash>.json` – the area index: postal codes, Finnish names and municipalities as
  parallel arrays, in postal code order.
- `data/m/<series>-<period>.<hash>.json` – the values of one map metric series and period, a year
  (`2025`) or a quarter (`2026Q3`): `{ "v": [...], "s": [...] }`, one entry per area in area index
  order. `v` holds the value, or `null` when `s` is not `0` or `1`; `s` is the state: `0` value,
  `1` the value of the area's price or rent area (quarterly series), `2` suppressed by Statistics
  Finland, `3` missing. Periods without any value get no file. The map metrics and their series
  are listed in `src/core/map-metrics.ts`. Price per m², number of transactions and price change
  have yearly series from 13mu and quarterly series (`*_q-<type>`) from 15is, one per dwelling
  type (`studio`, `flat2`, `flat3`, `row`); rent per m² (`rent_m2-<type>`, types `all`,
  `studio`, `flat2`, `flat3`) and rent change (`rent_change`) are quarterly only, from 15fa.
  Yearly price change is calculated by the build (see below); quarterly price change is the
  published change of the price index from the same quarter a year earlier, and rent change the
  published annual change of rents.
- `data/z/<table>.<hash>.json` – per quarterly table, the price or rent areas and cities its values
  belong to, and each postal code area's index among them, `-1` for an area outside all of them:
  `{ "areas": [{ "id", "name" }], "z": [...] }`, `z` in area index order. The build fails if two
  series of one table assign the areas differently. On the map, quarterly classes are computed
  over these areas, each counted once, and an area with `-1` is drawn in its own light grey.
- `data/r/<series>.<hash>.json` – reference values of one series:
  `{ "years": [...], "national": [...], "municipalities": { "<code>": [...] } }`, the median of the
  areas with a value per year, nationally and per municipality code. A municipal median needs at
  least 3 areas with a value and is `null` otherwise.
- `data/p/<series>-<year>.<hash>.json` – each area's national percentile in that year, as an array
  in area index order, `null` for an area without a value.
- `data/search.<hash>.json` – for the area search: `{ "sv": [...], "bbox": [...] }` in area index
  order. `sv` is the Swedish name, or an empty string when it is the same as the Finnish name;
  `bbox` is `[west, south, east, north]` in degrees, rounded to 4 decimals (about 10 m). Made by
  `search-data.ts`, which fails when an area has no feature or a feature has no area. The app
  loads it when the search box is first focused, not at start-up.
- `data/sources.<hash>.json` – for the "About the data" view: the statistics release and its
  sources, from `data/stats.lock.json`:
  `{ "release": { "tag", "date" }, "sources": [{ "id", "kind", "updated"?, "fetchedAt" }] }`. The
  release date is the date in the tag; `kind` is `table` or `classification`, and only tables have
  Statistics Finland's `updated` time. With a distance layer release it also has
  `"shops": { "tag", "osm", "count", "url" }` and, for the schools and daycares,
  `"places": { "tag", "osm", "url", "schools"?, "daycares"? }`, for the stations and stops
  `"transit": { "tag", "osm", "url", "read", "rail"?, "metro"?, "tram"?, "bus"? }` with the date the timetables were
  read and the counts, and with a building release
  `"buildings": { "tag", "date", "url" }`, where `date` is the building package's date, not the
  release's. The app loads it when the view is first opened, not at
  start-up. Every source needs a Finnish name in `src/i18n/fi.ts` (`source.<id>`, a
  classification without its date suffix); a unit test fails naming any source without one.
- `data-manifest.json` – version 3. Names the area index and the tiles, lists each map metric with
  its unit, kind (`level`, `change` or `share`), `derived: true` for metrics whose yearly figures
  are derived, source table per frequency (`sources: { "year", "quarter" }`), dwelling types and,
  per series, its periods (all years or all quarters, ascending), value files, preliminary periods,
  and for quarterly series the assignment file, for yearly series the reference file and percentile
  files. It gives the default selection (two-room flat prices in their latest year). The app
  rejects a manifest of another version, a series whose periods are not all of its frequency, or a
  file outside `data/m/`, `data/r/`, `data/p/` or `data/z/`. The app loads the reference and
  percentile files only on demand, and an assignment file only when quarterly data of its table is
  first shown, never at start-up. `search` names the
  search file and `sources` the sources file; the app works without them. `kunta`, when the
  statistics release has municipality series, names the municipality index and tiles and lists
  the Kunta level's statistics with their series, periods and `data/km/` files.

## Derived figures

The build calculates these from the checked statistics bundle; they are not part of the release.
Definitions are in `derive.ts` and the map metrics in `src/core/map-metrics.ts`.

- **Change %** from the calendar year before: price per m² of each dwelling type
  (`price_change-<type>`) and population (`population_change`):
  `(value(y) / value(y − 1) − 1) × 100`. The first year of a series, and a year whose previous year
  is not in the series, have no change.
- **Shares in %** of counts of the same area and year:
  - households: single, with children, adults only, pensioners, owner-occupied and rented
    (`households_*_share`), of all households;
  - dwellings in blocks of flats (`dwellings_blocks_share`), of all dwellings;
  - population aged 0–15, 16–24, 25–64 and 65+ (`age_*_share`), the sum of the published age bands
    within the group, of the population. The groups follow the published band edges.
- Change % and shares are rounded once, to one decimal.
- **State rule:** a derived value has a value only when every input has one. Otherwise it is
  suppressed (state `2`) if any input is suppressed, else missing (`3`). A zero denominator or a
  zero previous-year value also gives missing. Nothing is interpolated or carried over.
- **Reference values and percentiles** are written for every map series, published and derived,
  over the areas with a value only. Medians of whole-number series are rounded to whole numbers,
  others to one decimal. The percentile is `(lower + 0.5 × equal) / (n − 1) × 100`, rounded, where
  `n` is the number of areas with a value and `lower` and `equal` count the other areas; with fewer
  than two such areas there are no percentiles.
- **Data tests:** the build fails, naming the series, the year and the postal code or
  municipality, on a non-finite value, a share outside 0–100, a change outside −100–1,000 %, a
  percentile outside 0–100 or for an area without a value, a median outside the range of its
  values, or a municipality code that is not in `data/areas.csv`. Nothing is written then.
- On the map, change metrics are coloured with a diverging palette: the middle class holds the
  smallest changes in either direction (about a fifth of the areas, always including 0), and falls
  and rises beyond it get two classes each in their own hues. The legend of a derived metric says
  it is calculated from Statistics Finland data.

## Size budgets

Start-up data is what the page loads without a link: the manifest, the municipality index and the
value file of the default statistic; together they must stay under 150 KB gzipped. The search file is measured on its own, under 80 KB gzipped
(about 42 KB now). For each distance layer the check prints the number of tiles, the largest tile and
their total size; no tile of any layer may be over 100 KB gzipped. The other budgets are listed in `check-sizes.ts`.
