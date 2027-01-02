# etl/

The data pipeline. TypeScript scripts, run by Node directly, that:

1. **fetch** the Paavo geometry (WFS) and the statistics tables (PxWeb file interface, `.px`);
2. **normalise** the postal code level tables into series joined to the current postal code areas, check them with data tests (area counts, coverage, value ranges, no suppression markers as values, leading zeros kept) and package them as a GitHub Release asset;
3. **assign** the price areas, rent areas and regions of the quarterly tables to the postal code areas, and compute the projected population change of the municipalities. The build computes the other **derived figures**, such as yearly changes, shares, reference values and percentiles (`scripts/derive.ts`);
4. build the **distance layers** (grocery shops, comprehensive schools, upper secondary schools, daycares, railway stations, metro stations, tram stops and bus stops) and their road distance zones from OpenStreetMap (`layers/`).
5. build the **building figures** per postal code area from Ryhti, the built environment information system (`buildings/`).

A monthly workflow keeps the statistics current (see *Monthly update workflow* below).

## PC-Axis parser (`px/`)

`px/parse-px.ts` reads Statistics Finland's `.px` files into dimensions and cells with explicit states. See [px/README.md](px/README.md) for what it accepts and rejects.

## Statistics tables (`statfin/`, `fetch-tables.ts`)

`statfin/tables.ts` lists the tables the ETL uses: 13mu and 15is (dwelling prices), 15fa (rents), the Paavo tables 12ey, 12f1, 12f2 and 12f4, and the municipality tables 13mx (yearly dwelling prices), 14ww (income), 13ex (reported crimes), 14wx (the 2024 population projection) and the municipal key figures time series (`Kuntien_avainluvut`, file `142h_al<year>_ka_as.px`). To fetch them all:

```sh
npm run etl:fetch
```

For each table the command:

1. finds the current file in the PxWeb API listing (`https://pxdata.stat.fi/PxWeb/api/v1/fi/<database>/<folder>`) by the table id at the start of its title. Paavo tables come from the latest publication year folder. The key figures come from the latest area-division year folder, which must equal the geometry vintage, and are found by file name, since their folder's `142h -- ` title belongs to another table. A table that is missing from its folder stops the run, and the error says whether it was moved to the archive (`StatFin_Passiivi`);
2. downloads the complete `.px` file from the file interface (`https://pxdata.stat.fi/database/<database>/<folder>/<file>`) into `.cache/statfin/<database>/<folder>/` (60 s timeout, one retry on network errors, timeouts and HTTP 5xx);
3. parses it and prints one line: id, file, size, cell counts by state and, for Paavo, the publication year.

After the tables, it downloads every registered classification (`statfin/classifications.ts`) from Statistics Finland's open classification service (`https://api.stat.fi/classificationservice/open/api/classifications/v2/…`) as one JSON response each, into `.cache/statfin/classifications/<id>.json`, and prints its id, size and item count:

- `alue_43_20260625`: the quarterly price areas of 15is, with their postal code lists;
- `alue_44_20260101`: the rent areas of 15fa, with their postal code lists;
- `kunta_1_<vintage>0101#maakunta_1_<vintage>0101`: municipality → region of the geometry vintage (`data/geometry.lock.json`).

When every table and classification succeeds, it writes `.cache/statfin/sources.json` with one source entry each (URL, byte size, SHA-256, fetch time; for tables also the listing's `updated` time and, for Paavo, the publication year; classifications are marked `"kind": "classification"`), and exits with 0. If any download fails, the others still run, no `sources.json` is left behind, and the exit code is 1. A run downloads about 15 MB.

`npm run etl:fetch` needs network access to `pxdata.stat.fi` and `api.stat.fi`; `npm test` does not, because the tests use recorded listings and classification responses (`statfin/fixtures/`) and small `.px` fixtures (`px/fixtures/`) through an injected `fetch`.

## Statistics data (`normalise/`, `normalise-data.ts`)

The normalised statistics are kept as a GitHub Release asset, like the geometry. The repository holds only `data/stats.lock.json`: the asset URL, its file and content SHA-256 and size, the geometry vintage, one source entry per fetched table and classification, and a summary of every series (periods, number of areas with a value, SHA-256).

`normalise/catalogue.ts` lists the series:

- yearly, by postal code: dwelling prices and transaction counts by dwelling type from 13mu, and population, age groups, income, households and dwellings from the Paavo tables 12ey, 12f1, 12f2 and 12f4;
- quarterly, by coarse area (*zone series*): prices, transaction counts and annual price change by dwelling type from 15is (`price_m2_q-*`, `transactions_q-*`, `price_change_q-*`), and non-subsidised rents, their observation counts and the annual rent change from 15fa (`rent_m2-*`, `rent_obs-*`, `rent_change`);
- for each zone series, its region context twin `<id>-region`.

Each series names its source table, the cells it selects, its value bounds and the expected number of areas (regions, for context series) with a value in the latest period.

### Updating the statistics

The monthly workflow below does this on its own. By hand:

1. Fetch the tables, then normalise them:

   ```sh
   npm run etl:fetch
   npm run etl:normalise
   ```

   The command checks every fetched file against `sources.json`, selects the catalogued series, joins them to `data/areas.csv` (zone tables through their area classification, below) and runs the data tests. On any problem it writes nothing. If the series are identical to the release named in the lock file, it says so and writes nothing.

2. Otherwise it writes the release files to `.cache/stats/<tag>/` (the bundle, and the source `.px` files and classification responses as downloaded; only the municipality → region correspondence is stored with its map URLs sorted, because the service lists them in a different order on every request), writes `data/stats.lock.json` and prints a report: per series the latest count of areas with a value and its preliminary periods; the area assignment counts per zone table and the acknowledged codes; per municipality table the codes that are not current municipalities, with their latest year with data, and the municipalities the table does not cover; and against the previous release the added and removed series, and per series the changed areas and added or removed periods. For zone series, changed areas are counted per postal code area, so a revised price area value counts each of its areas.

3. Publish the release with the `gh release create stats-<date>-<sha8> …` command it prints.

4. Check that every published asset (the bundle and each source file) matches the lock file:

   ```sh
   npm run etl:verify-release
   ```

   It downloads each asset into an empty temporary directory, prints one line per asset and exits with 0 only if every size and SHA-256 matches; otherwise it names every missing or different asset.

5. Commit `data/stats.lock.json` on a branch and open a pull request with the change report. The build downloads the asset, checks its SHA-256, size, content and vintage, and runs the data tests on it.

`npm run etl:normalise -- --result <file>` also writes the outcome as JSON for automation: `{"status": "unchanged", "tag", "report"}`, or `{"status": "released", "tag", "releaseDir", "files", "lockPath", "title", "notes", "report"}` with paths relative to the project root. Nothing is written when the run fails.

### Monthly update workflow (`.github/workflows/update-stats.yml`)

The workflow runs on day 3 of every month at 05:17 UTC, and by hand from the Actions tab (*Data update* → *Run workflow*). Runs never overlap: a run started during another waits for it.

- **No new data:** the run ends green and creates nothing.
- **New data:** the `update` job fetches and normalises with a read-only token. The `publish` job then creates the release with the files of that run (or, on a rerun, checks the existing release of the same tag; it never replaces or deletes a release), runs `npm run etl:verify-release`, and commits the new lock file on the branch `etl/stats-update`, rebuilt from `main` each time. It opens one pull request *Update statistics to &lt;tag&gt;*, or updates the open one, with the release link and the change report (shortened if very long; the full report is in the run's `update-logs` artifact). GitHub holds the pull request's checks until a maintainer approves them, because the pull request comes from GitHub Actions.
- **Dry run:** *Run workflow* with *dry_run* ticked fetches and normalises only. When the data changed, the release files, the new lock file and `result.json` are kept as the run's `stats-release` artifact for two days; nothing is published.
- A manual start on any branch other than `main` never publishes.

**Reviewing the update pull request:** it changes only `data/stats.lock.json`, and the site keeps the current statistics until it is merged. Check the coverage counts and the changed series in the report against what Statistics Finland published, look at new unmapped or no longer needed acknowledged codes, click **Approve and run workflows** on the pull request so that CI and CodeQL run, wait for every required check, then approve and merge. The `main` ruleset requires a maintainer's approval for changes pushed by GitHub Actions.

**Failures:** a failed run opens one issue labelled `stats-update` with the failed step, the last 40 lines of its output and a link to the run, or comments on the issue that is already open. The next successful run closes it. Typical causes: a table moved to the archive, a changed table or classification (a new pinned classification id needs a code change), failing data tests, or a Statistics Finland outage (rerun later).

**January:** when Paavo of the new year is out but the geometry is not updated, normalisation fails with *update the geometry first (npm run etl:geometry -- --year &lt;year&gt;)*. Update the geometry by hand (below), merge it, then start the workflow again.

**Repository setting:** *Settings → Actions → General → Allow GitHub Actions to create and approve pull requests* must be on, or opening the pull request fails (and the failure issue says so).

**Disabled schedule:** GitHub disables scheduled workflows after 60 days without repository activity. Re-enable it in the Actions tab (*Data update* → *Enable workflow*).

### Bundle format

`stats.<sha8>.json.gz` is gzipped JSON, format 3:

```json
{ "format": 3, "vintage": 2026, "areas": ["00100", "…"],
  "municipalities": [{ "code": "005", "name": "Alajärvi" }, "…"],
  "series": [
    { "id": "price_m2-flat2", "unit": "EUR/m2", "table": "13mu",
      "periods": ["2009", "…"], "v": [[…]], "s": [[…]] },
    { "id": "price_m2_q-flat2", "unit": "EUR/m2", "table": "15is",
      "periods": ["2025Q1", "…"], "freq": "quarter", "preliminary": ["2026Q3"],
      "zones": [{ "id": "091-1", "name": "Helsinki 1" }, "…"], "z": [0, 0, 1, "…", -1],
      "v": [[…]], "s": [[…]] },
    { "id": "price_m2_q-flat2-region", "unit": "EUR/m2", "table": "15is",
      "periods": ["2025Q1", "…"], "freq": "quarter", "preliminary": ["2026Q3"],
      "by": "zone", "zones": [{ "id": "MK01", "name": "Uusimaa" }, "…"], "z": [0, "…", -1],
      "v": [[…]], "s": [[…]] },
    { "id": "price_m2-flats", "level": "kunta", "unit": "EUR/m2", "table": "13mx",
      "periods": ["2006", "…"], "v": [[…]], "s": [[…]] }
  ] }
```

`areas` is the postal code list of the geometry vintage, in `data/areas.csv` order. `municipalities` is the municipality list: the distinct municipality codes of `data/areas.csv`, in code order, with their Finnish names. For each series, `v[p][i]` is the value for period `p` and index `i`, and `s[p][i]` its state:

- `0` ok: a value published for the postal code area itself (or for the region, in a context series);
- `1` coarse: the value of the area's price area or city (zone series only);
- `2` suppressed by Statistics Finland (`...`);
- `3` missing (`.` or `..`, no row for the area, or no assigned area).

A value is `null` unless the state is `0` or `1`.

Rules for readers:

- `format` is 1, 2 or 3. A format 1 bundle (releases before the zone series) is read as format 2 without the optional keys, and a format 2 bundle as format 3 without municipalities.
- `level`: absent means the postal code level. `kunta` means indexed by `municipalities` (`v[p].length` equals the number of municipalities), without zones or coarse states. Municipality series come after the postal code series, and an id is unique within its level: `population` can occur once at each level. A municipality the table does not cover has state `3`. The lock file's series summaries carry the same `level`. A release without municipality series is valid: the app then offers no Kunta level.
- `freq`: absent means yearly (periods `YYYY`); `quarter` means periods `YYYYQn`.
- `preliminary`: periods that Statistics Finland marks as preliminary (`2026Q3*` in the source); absent means none. It never changes a state.
- `zones` and `z` come together. `z` has one entry per area: the index of its zone, or -1.
- `by`: absent means indexed by area (`v[p].length` equals the number of areas). `zone` means indexed by `zones` (region context series). Only area-indexed series are postal code area values; a context series is never shown as an area's value.
- State `1` appears only in area-indexed series with `zones`, and replaces `0` there. The source area of a coarse value is `zones[z[i]]`.
- The keys of a series are in the order `id, level, unit, table, periods, freq, preliminary, by, zones, z, v, s`, and absent keys are omitted. A yearly series is therefore serialised exactly as in format 1, and its SHA-256 in the lock file does not change.

### Municipality tables

The `kunta` level series come from tables published by municipality (13mx, 14ww, 13ex, 14wx and the key figures) and from the whole-city rows of 15is and 15fa. Each catalogued municipality table names its area variable and the pattern of its municipality codes (`091`, or `KU091` in area classifications); the whole country, regions, other groupings, "Ulkomaat" and unknown are left out.

- A code that is not in the municipality list (a municipality merged away) fails the run when it has a value in the table's latest period. Its earlier values are left out and listed in the report: 13mx still lists 9 municipalities merged since 2015.
- A municipality the table does not cover has no value and counts against the series' coverage: 13mx has no Åland municipalities, and 15is and 15fa publish only the cities with price or rent areas.
- 15is and 15fa publish Espoo and Kauniainen as one figure, `049` Espoo-Kauniainen; it fills both municipalities.
- A table in an older municipality division declares a merger map in the catalogue. 14wx uses the 2024 division with 309 municipalities: Pertunmaa (588) merged into Mäntyharju (507) on 2025-01-01, so its populations are added to Mäntyharju's, and the report lists the code as merged. With a merger map, every other code outside the municipality list fails the run, with or without data.
- `pop_projection_change` is the change, in %, from the projection's first year to 16 years later (2024–2040 for the 2024 projection): target ÷ base × 100 − 100, rounded to one decimal, with one period, the target year. It is ok only when both years are ok. A newer projection comes under a new table id, so discovery fails and the catalogue entry (id, area variable, item, merger map) is updated by hand.

### Zone tables: area assignment

15is (quarterly dwelling prices) and 15fa (rents) are published for city price areas, cities and regions, not for postal codes. Each table names its area classification in its area dimension; the catalogue pins the expected id (`alue_43_20260625` for 15is, `alue_44_20260101` for 15fa), and a different id fails the run.

Each postal code area of `data/areas.csv` gets, for each zone table:

1. the city price area whose postal code list in the classification contains the area. When an item has an updated (`päivitettävä`) list as well as the original (`alkuperäinen`) one, the updated list is used;
2. otherwise its municipality, if the table publishes that municipality as a city without price areas;
3. otherwise no area: its entries are `missing`.

The area's value is that area's value with the state `coarse` (or its `suppressed`/`missing` state). Regions are never assigned as an area's value: the region values are kept in the `-region` context series, and each area's region comes from the municipality → region correspondence of the geometry vintage. Åland is in no region of these tables.

The run fails, and writes nothing, when a postal code is in two price areas, when a listed code is not in the geometry, when an area of a city with price areas is in none of its lists, or when the table's price areas differ from the classification's. The last two kinds of finding can be acknowledged in the catalogue with a reason; today:

- `15is 02290` and `15fa 02290`: listed, but merged into 02210 in the 2026 division;
- `15fa 00800`: missing from the rent classification's Helsinki 2 list, which lacks the update the price classification has.

Acknowledged codes are printed in the report; one that is no longer needed is reported so it can be removed. Listed codes that lie in another municipality than their price area's city (today 02700 Kauniainen and 53850 Taipalsaari) are printed for information.

**When a classification id changes** (usually with the yearly area update): the run fails and names the table, the expected id and the found one. Update the id in `statfin/classifications.ts` and the catalogue in a reviewed pull request, fetch, and review the assignment counts and acknowledged codes in the report.

### Postal codes outside the geometry

Paavo tables must have exactly the geometry areas; their whole-country row (`SSS`) is dropped. The price table 13mu uses an older postal code classification. A 13mu code that is not in the geometry fails the run unless it is listed in the catalogue's acknowledged codes with a reason (today 42720, merged into 42700). Acknowledged codes are reported, and the report says when one no longer has data so it can be removed.

### January: geometry and Paavo together

Paavo tables of a new publication year use the new postal code division. Update the geometry first (below), then fetch and normalise: the run fails if the Paavo classification year does not match the geometry vintage, or if Paavo and geometry areas differ. The new vintage also selects the new municipality → region correspondence, and the price and rent area lists are checked against the new areas, so expect to review their acknowledged codes as well.

## Distance layers (`layers/`)

The map can show where a place of a layer is within a chosen distance by road: 250 m, 500 m, 1, 2, 3, 4, 5 or 10 km, starting at 1 km for railway stations. The list is in `src/core/distance-layers.ts`. There are eight layers: grocery shops (`shops`, "Ruokakaupat"), comprehensive schools (`school`, "Peruskoulut"), upper secondary schools (`upper`, "Lukiot"), daycares (`daycare`, "Päiväkodit"), railway stations (`rail`, "Juna-asemat"), metro stations (`metro`, "Metroasemat"), tram stops (`tram`, "Raitiovaunupysäkit") and bus stops (`bus`, "Bussipysäkit"). Their sources and licences are listed below.

The road data comes from OpenStreetMap through Geofabrik's daily Finland extract (`finland-latest.osm.pbf`, about 0.8 GB), or, when Geofabrik refuses or fails, the same daily extract from the OpenStreetMap France mirror. The pipeline clips either to the committed boundary `etl/layers/finland.poly` (Geofabrik's Finland polygon), so both give the same area.

**Tools:** `osmium-tool` (1.18 or later), GDAL (`gdal-bin`, 3.8 or later) and `unzip`, installed from the Ubuntu packages in the update job; locally `apt install osmium-tool gdal-bin unzip`. No npm dependency processes the data.

**Pipeline** (`npm run etl:shops -- --pbf <extract> --repo <owner/name>`): the extract is filtered, clipped and loaded, and the road graph, the raster grid and the Finland mask are built, once for all layers. Then each layer runs on its own, one after another, so memory stays at about one layer's worth:

1. `osmium tags-filter` keeps the car road types (motorway to service roads), ferries, `shop=supermarket|grocery|convenience` and `amenity=kindergarten`; `osmium cat -f opl` writes them as text.
2. `load.ts` reads the OPL into sorted typed arrays and an undirected road graph, and keeps the shops and the kindergartens apart. Private and no-access roads are left out, and a ferry counts only when it carries cars (`motor_vehicle=yes` or `motorcar=yes`). One-way rules are ignored.
3. Each layer's `points` gives its places. For shops, `select.ts` and `chains.ts` decide which count: supermarkets and groceries; convenience shops of a listed grocery chain (by `brand:wikidata` or `brand`); and convenience shops without any brand unless their name looks like a kiosk or a fuel station's shop. Closed shops and fuel stations' shops never count. A node inside its building counts once.
4. Per layer, `distance.ts` joins each place to the nearest road within 500 m that belongs to a connected network of at least 10 km, or else to the nearest road of any kind (as on a small island), and runs one Dijkstra search from all of them at once, up to the layer's longest distance. All distances are in ETRS-TM35FIN metres (`tm35fin.ts`).
5. `raster.ts` gives every 100 m cell within 300 m of a road point that point's road distance plus the straight line, and cuts the cells into one band per distance of the layer, labelled with it (0.25, 0.5, 1, 2, 3, 4, 5 and 10, from 1 for railway stations). The byte codes count quarter kilometres (1 up to 0.25 km, 4k up to k km, 84 for band 21), and `polygons.ts` writes each band's label `km` as code / 4. Every other cell inside `finland.poly` gets band 21: no place of the layer within its longest distance by road, or further than 300 m from a road. The map dims everything beyond the chosen distance, so band 21 makes remote places dim too.
6. `polygons.ts` runs `gdal_polygonize` and `ogr2ogr` (simplified by 15 m, WGS84, 5 decimals) and writes the sorted, gzipped GeoJSON.
7. `check.ts` fails the run, writing nothing, unless every layer passes its own checks (for shops: 2,300–5,000 shops and no more than 10 % fewer than in the locked release), everything is within Finland, every band of the layer and band 21 exist, there are at least 20 car ferries, and every point in `reference.json` is within 15 % or 1 km (for bus stops 200 m) of its recorded road distance. A point further than the layer's longest distance must be in band 21.

**Sources and licences per layer:**

| Layer | Places from | Licence of the places |
| --- | --- | --- |
| `shops` (Ruokakaupat) | OpenStreetMap `shop=*` | ODbL 1.0, © OpenStreetMap contributors |
| `school` (Peruskoulut), `upper` (Lukiot) | Statistics Finland, register of educational institutions (WFS `oppilaitokset:oppilaitokset`) | CC BY 4.0, Tilastokeskus |
| `daycare` (Päiväkodit) | Suomi.fi-palvelutietovaranto, filled with OpenStreetMap `amenity=kindergarten` | CC0 (Suomi.fi-palvelutietovaranto terms of 17.9.2025, section 7), credited as "Suomi.fi-palvelutietovaranto"; the OpenStreetMap fill is ODbL 1.0 |
| `rail` (Juna-asemat) | Fintraffic's passenger train timetable (GTFS) and station list, `rata.digitraffic.fi` | CC BY 4.0, Fintraffic / digitraffic.fi |
| `metro` (Metroasemat) | the timetable (GTFS) of HSL | CC BY 4.0, HSL |
| `tram` (Raitiovaunupysäkit) | the timetables (GTFS) of HSL and Tampere | CC BY 4.0, HSL and Tampereen kaupunki |
| `bus` (Bussipysäkit) | Fintraffic's national timetable (GTFS) `finland_gtfs.zip` | CC BY 4.0, Fintraffic |

**Daycare names** (`daycares.ts`): Suomi.fi-palvelutietovaranto can give a daycare a name and an alternative name in one language, in no fixed order. The one its `displayNameType` says to show is used, else the `Name`, so a daycare does not change its name from run to run. Offices, service desks and administrations are linked to the daycare services too; they are left out when any of their names says so and none names a daycare.

**Stations and stops** (`rail.ts`, `tram.ts`, `bus.ts`): the timetable zips are downloaded before the extract work, and `gtfs.ts` streams each needed file out of them with `unzip`, so the gigabytes of stop times are never in memory at once. The national timetable is compared with the SHA-256 published beside it.

- `rail` takes route types 2 and 100–117 of Fintraffic's timetable, in the stations the station list places in Finland. `metro` takes the metro (1) of HSL, and `tram` the trams (0 and 900–906) of HSL and Tampere, read once for both layers. HSL's commuter trains are left out, because Fintraffic's timetable has them.
- `bus` takes route types 3, 200–299 and 700–799 of the national timetable, but not school buses (712) or demand-responsive buses (715). Stops outside `finland.poly` are left out.
- A place counts when passengers can board or leave there on at least 8 of the 30 days from the run date. This leaves out places with only occasional service. The run fails when a timetable ends less than 14 days ahead.
- `places-merge.ts` makes one place of the platforms with the same parent station, and otherwise of the stops of one kind and name within 200 m of each other. Tampere's direction letters (" A", " B") and the national timetable's (" P", " E", " I", " L") are removed first.
- The run fails unless there are 175–230 railway stations, 25–45 metro stations, 140–280 tram stops from HSL and 25–70 from Tampere, 32,000–45,000 bus stops in all and in each of ten cities at least the number in `bus.ts` (about 70 % of the stops on 25 December 2026), or when a layer has over 10 % fewer places than the locked release.

Every layer's zones are derived from OpenStreetMap roads, so the release is published under the Open Database License 1.0, © OpenStreetMap contributors, crediting every other source, in files separate from the statistics (CC BY 4.0). The release is where the derived database is offered.

**Release:** `layers-<YYYY-MM-DD>-<sha8>`, titled "Distance layers <date>", where `sha8` comes from every asset's name and content hash. Per layer it holds `<layer>.points.geojson.gz` (for shops: points with OSM type, id, kind, name and chain) and `<layer>.zones.geojson.gz` (non-overlapping band polygons with the layer's distances as `km`, and 21 beyond the longest), and once `summary.json`: the extract's URL, size, SHA-256, MD5 and OpenStreetMap timestamp, the network's length, the tool versions, the grid, the licence, and under `layers.<id>` each layer's label, counts (for shops by kind and chain), what was left out and places without a road. The same extract gives byte-identical assets. The run writes the release files to `.cache/shops/<tag>/`, rewrites `data/layers.lock.json` (the tag, the OpenStreetMap timestamp, the school register's year, the dates PTV and the timetables were read, each layer's count and every asset's URL, size and SHA-256) and prints the `gh release create` command.

**Check a published release:** `npm run etl:verify-release -- --kind layers` downloads every asset named in `data/layers.lock.json` and compares its size and SHA-256.

**In the site build:** the build reads `data/layers.lock.json` and builds one tile set per layer the release has, leaving out a layer it lacks. The railway, metro and tram layers share one tile set. A release from before the metro stations had a layer of their own has them mixed with the tram stops, so its `tram` is left out. Without the file it has no distance layers.

**Monthly update:** the jobs `layers-update`, `layers-publish` and `layers-report` of the monthly workflow do the same as the statistics jobs, with the branch `etl/layers-update`, the pull request *Update distance layers to &lt;tag&gt;* and the issue label `layers-update`. They run on their own: a statistics failure does not stop them, and a layer failure does not stop the statistics. The update job retries each source, also on refused connections, falls back to the mirror, checks the extract against its source's MD5 and runs `npm run etl:shops:smoke` before the real data. The pull request gives each layer's count, its change and its places without a road, the daycares by source, the tram stops by source, the bus stops of ten cities beside their minimums, and the municipalities with no PTV daycare, from the `counts` of the run's result file. When the OpenStreetMap data is older than that of the locked release, as when the mirror lags behind, the report and the pull request say so.

**Smoke test** (`npm run etl:shops:smoke`, needs the tools; not part of `npm run check`): runs the whole pipeline twice on the hand-made network in `layers/fixtures/smoke.opl` and checks byte-identical assets, non-overlapping bands from each layer's shortest distance, band 21 for the rest of the fixture, the shop rules and the expected road distances, including across a car ferry.

**Reference points:** `layers/reference.json` holds 54 places with the road distance to the nearest place of a layer, each measured once with a public road router and dated. When a point fails, the run names both distances and both places: a closed or new place is fixed by a reviewed edit of the file, anything else is a bug.

**Adding a layer:**

1. Write the layer in its own file next to `shops.ts`, implementing `Layer` from `layer.ts`: `id` (as in the release and the app), `label` (its Finnish name), `points(ctx)` (its places in a fixed order, from the loaded extract in `ctx` or from its own source), `check(points, previous)` (problems with the places, given the locked count), `nameOf(point)` (the name a reference point reports) and `write(dir, name, points)` (its points asset).
2. If its places come from OpenStreetMap, add their tags to `OSMIUM_FILTER` in `pipeline.ts` and keep them apart in `load.ts`, so they never mix into another layer.
3. Run it in `runPipeline` in `pipeline.ts` with `runLayer`, after the shop layer, and add its entry under `layers` in `summary.ts`. The lock file takes each layer's count from the summary.
4. Add its reference points, measured by hand with a public road router and dated, and extend the smoke fixture with places of the new kind.
5. Add unit tests for its selection and checks, and run `npm run check` and `npm run etl:shops:smoke`.

## Buildings (`buildings/`)

Eight series per postal code area describe the dwelling stock and new housing: the median building year of the dwellings (`building_year_median`), the shares of dwellings built in 2000 or later and before 1970, the share heated by district heating, the dwellings completed each year from 2010, the dwellings under construction, the permitted dwellings not yet started, and the coming supply as a share of the stock (`supply_share`). The data comes from Ryhti (Rakennetun ympäristön tietojärjestelmä), kept by the Finnish Environment Institute (Syke):

- the daily package of completed buildings, `https://paikkatiedot.ymparisto.fi/geoserver/www/open_building.csv.gz` (about 290 MB gzipped, 3.8 M rows, points in ETRS-TM35FIN). It has no checksum, so the download is checked against its `Content-Length`;
- the permit service, an OGC API Features collection (`ryhti_permit/open_permit_building`), asked with a CQL2 filter for new buildings (construction action 01) with main purpose 05 or 06 that are planned (1) or started (2). The service filters; about 15,000 features come back in pages of 1,000, and the run fails unless it reads exactly the number the service reports.

**Pipeline** (`npm run etl:buildings -- --repo <owner/name>`, about 3–10 minutes and 400 MB of memory, no other tools needed):

1. `download.ts` fetches the package into `.cache/buildings/work/` (`--work <dir>` to change it), retrying once. Its `Last-Modified` date is the date of the figures.
2. `../csv.ts` streams the gzipped CSV and reads only the needed columns; `codes.ts` checks every code value against its `uri.suomi.fi` code list.
3. `place.ts` places each building and permit point in the postal code area that contains it, in the locked geometry of `data/geometry.lock.json` (downloaded and checked like the site build does), not by the address's postal code.
4. `figures.ts` counts the dwellings (`apartment_count`) of residential buildings (main purpose 05 or 06) that are not demolished and in use (life cycle state not 04–07). Completion years before 1800 or after the package date are unknown. An area with fewer than 10 counted dwellings has no stock values and no supply share, and a share or the median needs its value known for at least half of the area's dwellings. The median is over dwellings, each counting once. Heating source 01 is district heating; an empty source is unknown.
5. Permits: an expired permit never counts. A planned permit counts when decided within 24 months of the package date; a started one when construction started (or, without a start date, the permit was decided) within 5 years, because many finished buildings never have their permit marked completed. `supply_share` is the dwellings under construction and permitted, as a share of the area's stock.
6. `series.ts` builds the bundle in the statistics bundle's format, with the areas in `data/areas.csv` order, and `check.ts` fails the run, writing nothing, unless at least 95 % of the counted dwellings are inside a postal code area, the national total is 2.8–3.6 M dwellings, every value is within its series' bounds and each series has a value in enough areas. The coverage floors are about 3 % below the counts of the first real run (2,920 areas for the dwelling counts, 2,900 for the year-based series, 2,880 for district heating).

**Release:** `buildings-<YYYY-MM-DD>-<sha8>`, where the date is the run's UTC date and `sha8` comes from the bundle's uncompressed content, with `buildings.<sha8>.json.gz` (the bundle), `permits.geojson.gz` (the permit features read, trimmed to the fields used, with the area each was placed in) and `summary.json` (the package's URL, date, size and SHA-256, the permit query and count, the geometry vintage, and per municipality the buildings outside every area, the dwellings with an unknown year or heating source and the stale started permits). When every series has the same SHA-256 as in `data/buildings.lock.json`, the run writes nothing, even if the package is newer. Otherwise it writes the release to `.cache/buildings/<tag>/`, rewrites `data/buildings.lock.json` (the tag, the package, the permit query and its count, the vintage, every asset's URL, size and SHA-256, and per series its periods, areas with a value and SHA-256) and prints the report and the `gh release create` command. `--result <file>` also writes the outcome as JSON for the update workflow.

**Licence:** Ryhti's open data is licensed under CC BY 4.0. The site and the release credit it as *Rakennetun ympäristön tietojärjestelmä Ryhti / Lähde: Syke*.

**Updating by hand:**

```sh
npm run etl:buildings -- --repo <owner/name>
# publish the release with the printed gh release create command, then:
npm run etl:verify-release -- --kind buildings
# and commit data/buildings.lock.json in a pull request
```

The report shows the counts left out and, per series, the areas with a value and their change since the locked release. Review a drop in coverage before publishing.

**Monthly update:** the jobs `buildings-update`, `buildings-publish` and `buildings-report` of the monthly workflow do the same as the layer jobs, with the branch `etl/buildings-update`, the pull request *Update buildings to &lt;tag&gt;* (its body has a table of each series' coverage and change, and the unplaced share) and the issue label `buildings-update`. They depend on no statistics or layer job. `buildings-update` has a read-only token; only `buildings-publish` writes the release, the branch and the pull request, in a concurrency group of its own.

## Postal code area geometry (`geometry/`)

The map is built from Statistics Finland's postal code areas (Paavo, the shoreline-clipped WFS layer `postialue:pno_<year>`, CC BY 4.0). The raw layer is too large for git, so it is kept as a GitHub Release asset, and the repository holds only what the build needs to find and check it:

- `data/geometry.lock.json` – the asset's URL, SHA-256 and size, the vintage year and the source layer;
- `data/areas.csv` – postal code, Finnish and Swedish name, municipality code and Finnish municipality name of every area.

### Yearly update (January, when Statistics Finland publishes the new division)

1. Create the snapshot:

   ```sh
   npm run etl:geometry -- --year 2027
   ```

   It fetches the layer and the municipality names, checks them (2,900–3,100 areas, five-digit unique codes, every area named and in a known municipality), and writes the gzipped asset to `.cache/geometry/`, `data/areas.csv` and `data/geometry.lock.json`. On any problem it writes nothing.

2. Review `git diff data/`: the area list shows new, removed and renamed areas row by row.

3. Publish the asset with the `gh release create geometry-<year> …` command the snapshot prints. The tag is `geometry-<year>` and the asset name contains the start of its SHA-256.

4. Check that the published asset matches the lock file:

   ```sh
   curl -sL "$(node -p "require('./data/geometry.lock.json').url")" | sha256sum
   ```

5. Commit `data/` on a branch and open a pull request. The build downloads the asset, checks its SHA-256 and size against the lock file, and fails on any difference.

Requests to Statistics Finland use the user agent `investmap-etl` and no credentials. `npm test` never uses the network.
