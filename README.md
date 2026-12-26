# InvestMap

A browser-based map of Finnish municipalities and postal code areas, in Finnish (Sijoituskartta).
The panel at the left has a tab for each level: "Kunnat", which the page opens with, compares
municipalities, and "Postinumeroalueet" goes on to the postal code areas at the same place on the
map. In each tab the user chooses:

- **One statistic that colours the map** ("Näytä kartalla"), such as price per m² or number of
  transactions of old dwellings by dwelling type, rent, population, income, households and
  dwellings, and figures calculated from them, such as yearly change and age structure. Net
  migration, the employment rate and the crime rate are offered for municipalities only.
- **Any number of conditions** ("Ehdot"): limits on statistics, and the greatest distance by road
  to a grocery shop, school, daycare, station or stop. Places that miss a condition fade, and
  places that meet all of them get an outline. For municipalities the only distance is that to a
  railway station, since the other places are found in practically every municipality.

The menus list both in the same order: prices and rents, demand, housing and construction,
services, public transport and safety. A choice that the other tab does not have comes back when
the user returns. On wide screens the panel folds to a strip at the left edge, and the legend moves
onto the map; on phones the panel is under "Valinnat".

Quarterly prices and rents are published only for price and rent areas and cities, so every postal
code area in such an area shows that area's value, marked as such, and the rest are drawn as having
no quarterly data at that level. Tapping an area shows its name, its value, whether it meets each
condition, and all its figures and charts.

The legend's info button lists the source of each statistic in use, and opens "Tietoa aineistosta"
(about the data): every table and classification the map uses, with its id and, for tables,
Statistics Finland's last update date; the licences and the basemap's sources; the known
limitations of the data (suppressed values, prices published for only some areas, quarterly data by
price and rent area, statistical postal code areas and changing area divisions); a privacy note;
and the notice that InvestMap shows statistics and is not investment advice. Its dates come from
the site's own data, written by the build from the statistics lock file. The app never contacts
Statistics Finland.

An area can also be found by searching: by postal code, by its Finnish or Swedish name or a word
of it, or by municipality. In the tab "Kunnat" the same words suggest the municipality. Choosing a
suggestion shows the area as if it had been tapped and brings it into view. Letters with or without
Nordic marks match the same (`toolo` finds Töölö).

The address keeps the view, so it can be shared or bookmarked. The hash holds the level, the
statistic on the map, the conditions, the selected area and the map position:

```text
#v=3&lvl=pno&c=price_m2.flat2&f=price_m2.flat2:-2500,income_median:26606-&pno=40100&shops=5&map=11/62.2420/25.7470
```

- `v` is the link format version and `lvl` the level, `kunta` or `pno`.
- `c` is the statistic on the map, with its dwelling type (`price_m2.flat2`) and `.q` for quarterly
  data. The latest period is always shown.
- `f` lists the statistic conditions, each with its limits as `min-max`; either can be left out.
- `shops`, `school`, `upper`, `daycare`, `rail`, `metro`, `tram` and `bus` are the distances in
  kilometres; one that is not offered opens as the nearest one that is.
- `pno` or `kunta` is the code of the selected area, `view=table` opens the table, and `map` is the
  zoom, latitude and longitude.

The hash is updated in place as the view changes, without adding browser history entries. Each
value is checked on its own: an unknown statistic gives the default one, an area that no longer
exists no selection, and a map position outside Finland the whole country; the rest of the link is
still used. Links of the versions 1 and 2 keep working and are rewritten in the current format:
their first statistic colours the map, and those with a limit become conditions. A link without a
level is of the postal code areas.

The site is static: it is built into `dist/` and served from Cloudflare Workers static assets.
There is no server code, no cookies and no third-party scripts.

## Development

Requires Node 26 (see `.nvmrc`) and [tippecanoe](https://github.com/felt/tippecanoe) v2.53.0 on
the `PATH` for the map tiles (CI builds it from the tag's source), and GDAL's `ogr2ogr` with
SpatiaLite (Debian/Ubuntu: `gdal-bin`), which cuts the distance layers' zones along the area
borders. The cut takes about ten minutes for each of the large layers and is kept in
`.cache/shop-split/`, one file per layer.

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
