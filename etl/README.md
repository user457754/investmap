# etl/

The data pipeline. TypeScript scripts, run by Node directly, that:

1. **fetch** the Paavo geometry (WFS) and the statistics tables (PxWeb file interface, `.px`);
2. **normalise** them into the long format `(postal_code, metric, period, value, state)`;
3. compute **derived figures** (change percentages, percentiles, reference values, rent areas);
4. **validate** the result with data tests (area counts, value ranges, no suppression markers as values, leading zeros kept);
5. write text data to `data/` and a change report for the scheduled PR.

The statistics adapters, data tests and scheduled job arrive in later changes.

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
