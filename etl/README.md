# etl/

The data pipeline. TypeScript scripts, run by Node directly, that:

1. **fetch** the Paavo geometry (WFS) and the statistics tables (PxWeb file interface, `.px`);
2. **normalise** the postal code level tables into series joined to the current postal code areas, check them with data tests (area counts, coverage, value ranges, no suppression markers as values, leading zeros kept) and package them as a GitHub Release asset;
3. compute **derived figures** (change percentages, percentiles, reference values, rent areas).

Derived figures and the scheduled job arrive in later changes.

## PC-Axis parser (`px/`)

`px/parse-px.ts` reads Statistics Finland's `.px` files into dimensions and cells with explicit states. See [px/README.md](px/README.md) for what it accepts and rejects.

## Statistics tables (`statfin/`, `fetch-tables.ts`)

`statfin/tables.ts` lists the tables the ETL uses: 13mu and 15is (dwelling prices), 15fa (rents), and the Paavo tables 12ey, 12f1, 12f2 and 12f4. To fetch them all:

```sh
npm run etl:fetch
```

For each table the command:

1. finds the current file in the PxWeb API listing (`https://pxdata.stat.fi/PxWeb/api/v1/fi/<database>/<folder>`) by the table id at the start of its title. Paavo tables come from the latest publication year folder. A table that is missing from its folder stops the run, and the error says whether it was moved to the archive (`StatFin_Passiivi`);
2. downloads the complete `.px` file from the file interface (`https://pxdata.stat.fi/database/<database>/<folder>/<file>`) into `.cache/statfin/<database>/<folder>/` (60 s timeout, one retry on network errors, timeouts and HTTP 5xx);
3. parses it and prints one line: id, file, size, cell counts by state and, for Paavo, the publication year.

When every table succeeds, it writes `.cache/statfin/sources.json` with one source entry per table (URL, the listing's `updated` time, byte size, SHA-256, fetch time and, for Paavo, the publication year), and exits with 0. If any table fails, the other tables still run, no `sources.json` is left behind, and the exit code is 1. A run downloads about 15 MB.

`npm run etl:fetch` needs network access to `pxdata.stat.fi`; `npm test` does not, because the tests use recorded listings (`statfin/fixtures/`) and small `.px` fixtures (`px/fixtures/`) through an injected `fetch`.

## Statistics data (`normalise/`, `normalise-data.ts`)

The normalised statistics are kept as a GitHub Release asset, like the geometry. The repository holds only `data/stats.lock.json`: the asset URL, its file and content SHA-256 and size, the geometry vintage, one source entry per fetched table and a summary of every series (periods, ok count, SHA-256).

`normalise/catalogue.ts` lists the series: dwelling prices and transaction counts by dwelling type from 13mu, and population, age groups, income, households and dwellings from the Paavo tables 12ey, 12f1, 12f2 and 12f4. Each series names its source table, the cells it selects and the expected number of areas with a value.

### Updating the statistics

1. Fetch the tables, then normalise them:

   ```sh
   npm run etl:fetch
   npm run etl:normalise
   ```

   The command checks every fetched file against `sources.json`, selects the catalogued series, joins them to `data/areas.csv` and runs the data tests. On any problem it writes nothing. If the series are identical to the release named in the lock file, it says so and writes nothing.

2. Otherwise it writes the release files to `.cache/stats/<tag>/` (the bundle and the source `.px` files as downloaded), writes `data/stats.lock.json` and prints a change report against the previous release: added and removed series, and per series the changed areas and added or removed periods.

3. Publish the release with the `gh release create stats-<date>-<sha8> …` command it prints.

4. Check that the published asset matches the lock file:

   ```sh
   curl -sL "$(node -p "require('./data/stats.lock.json').url")" | sha256sum
   ```

5. Commit `data/stats.lock.json` on a branch and open a pull request with the change report. The build downloads the asset, checks its SHA-256, size, content and vintage, and runs the data tests on it.

### Bundle format

`stats.<sha8>.json.gz` is gzipped JSON:

```json
{ "format": 1, "vintage": 2026, "areas": ["00100", "…"],
  "series": [{ "id": "price_m2-flat2", "unit": "EUR/m2", "table": "13mu",
               "periods": ["2009", "…"], "v": [[…]], "s": [[…]] }] }
```

`areas` is the postal code list of the geometry vintage, in `data/areas.csv` order. For each series, `v[p][a]` is the value for period `p` and area `a`, and `s[p][a]` its state: `0` value, `2` suppressed by Statistics Finland (`...`), `3` missing (`.` or `..`, or no row for the area). A value is `0` whenever the state is not `0`.

### Postal codes outside the geometry

Paavo tables must have exactly the geometry areas; their whole-country row (`SSS`) is dropped. The price table uses an older postal code classification. A price table code that is not in the geometry fails the run unless it is listed in the catalogue's acknowledged codes with a reason (today 42720, merged into 42700). Acknowledged codes are reported, and the report says when one no longer has data so it can be removed.

### January: geometry and Paavo together

Paavo tables of a new publication year use the new postal code division. Update the geometry first (below), then fetch and normalise: the run fails if the Paavo classification year does not match the geometry vintage, or if Paavo and geometry areas differ.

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
