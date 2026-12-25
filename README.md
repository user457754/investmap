# InvestMap

A browser-based map of Finnish postal code areas, in Finnish (Sijoituskartta). The map colours
every postal code area of the whole country by a statistic: price per m² and number of transactions
of old dwellings by dwelling type, population, mean and median income, households, average household
size and dwellings, for every year Statistics Finland publishes. It also shows figures calculated
from them: the yearly change of prices and population, the age structure, household types, tenure
and the share of dwellings in blocks of flats. Prices and numbers of transactions can also be shown
by quarter, and free-market rents (rent per m² and its annual change) are quarterly only; Statistics
Finland publishes these only for price and rent areas and cities, so every postal code area in such
an area shows that area's value, marked as such, and the rest are drawn as having no quarterly data
at that level. Tapping an area shows its postal code, name, municipality and the value of the
selected statistic.

InvestMap shows statistics. It is not investment advice. The page says so at all times: in the
side panel on wide screens, and as one line at the bottom edge of the map on phones.

The "Tietoa aineistosta" (about the data) button, in the side panel or under "Valinnat" on phones,
opens a view that lists every Statistics Finland table and classification the map uses, with its
id and, for tables, Statistics Finland's last update date; the licence and the basemap's sources;
the known limitations of the data (suppressed values, prices published for only some areas,
quarterly data by price and rent area, statistical postal code areas and changing area divisions);
and a privacy note. Its dates come from the site's own data, written by the build from the
statistics lock file: the date the statistics release was made (from its tag) and the newest update
date among the tables. The app never contacts Statistics Finland.

An area can also be found by searching: by postal code, by its Finnish or Swedish name or a word
of it, or by municipality. Choosing a suggestion shows the area as if it had been tapped and
brings it into view. Letters with or without Nordic marks match the same (`toolo` finds Töölö).

The address keeps the view, so it can be shared or bookmarked. The hash holds the statistic, the
dwelling type, the period, the selected area and the map position:

```text
#v=1&m=price_m2&dt=row&y=2024&pno=40100&map=11/62.2420/25.7470
```

`v` is the link format version, `m` the statistic, `dt` the dwelling type (only for statistics by
dwelling type), `y` a year (`2024`) or a quarter (`2026Q3`), `pno` the postal code of the selected
area (only when one is selected) and `map` the zoom, latitude and longitude. The hash is updated
in place as the view changes, without adding browser history entries. Each value is checked on
its own: an unknown statistic or dwelling type gives the default one, a period without data the
nearest one, a postal code that no longer exists no selection, and a map position outside Finland
the whole country; the rest of the link is still used. Links without `v` are read as version 1,
and every later version of the format keeps reading version 1 links.

The site is static: it is built into `dist/` and served from Cloudflare Workers static assets.
There is no server code, no cookies and no third-party scripts.

## Development

Requires Node 26 (see `.nvmrc`) and [tippecanoe](https://github.com/felt/tippecanoe) v2.53.0 on
the `PATH` for the map tiles (CI builds it from the tag's source), and GDAL's `ogr2ogr` with
SpatiaLite (Debian/Ubuntu: `gdal-bin`), which cuts the distance layers' zones along the postal code
areas. The cut takes a few minutes and is kept in `.cache/shop-split/`, one file per layer.

```sh
npm ci
npm run check         # type check, lint, format check, unit tests
npm run build         # app + map data into dist/
npm run check:sizes   # size budgets and hosting limits on dist/
npm run preview       # serve dist/ at http://localhost:4173 with the production security headers
npm run e2e           # browser tests against dist/ (first time: install Chromium, see below)
```

Install the browser for the tests once with
`node node_modules/@playwright/test/cli.js install chromium`.

Tools run only through npm scripts (`.npmrc` sets `bin-links=false`).

The build downloads the postal code area snapshot named in `data/geometry.lock.json` and the
statistics bundle named in `data/stats.lock.json` from this repository's GitHub Releases, checks
their SHA-256 and caches them in `.cache/`. See [etl/README.md](etl/README.md) for how they are
updated, and [scripts/README.md](scripts/README.md) for the files the build publishes.

## Deployment

Every push to `main` deploys the site after all checks have passed (`deploy` job in
`.github/workflows/ci.yml`). Pull requests are never deployed.

## Security

Please report vulnerabilities privately through GitHub's
[security advisories](https://github.com/user457754/investmap/security/advisories/new).

## Licence

All rights reserved – see [LICENSE](LICENSE).

## Attribution

- Postal code areas and statistics: Statistics Finland,
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Distance layers: roads and grocery shops © OpenStreetMap contributors, ODbL 1.0; schools
  Statistics Finland, CC BY 4.0; daycares Suomi.fi-palvelutietovaranto, CC0, and OpenStreetMap;
  railway stations Fintraffic / digitraffic.fi, CC BY 4.0; metro stations HSL, CC BY 4.0; tram stops
  HSL and Tampereen kaupunki, CC BY 4.0; bus stops Fintraffic, CC BY 4.0.
- Basemap: [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/),
  data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
