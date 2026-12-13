# InvestMap

A browser-based map of Finnish postal code areas, in Finnish (Sijoituskartta). The current version shows the
postal code areas of the whole country on a map; tapping an area shows its postal code, name and
municipality. Housing, population and income statistics come later.

InvestMap shows statistics. It is not investment advice.

The site is static: it is built into `dist/` and served from Cloudflare Workers static assets.
There is no server code, no cookies and no third-party scripts.

## Development

Requires Node 26 (see `.nvmrc`) and [tippecanoe](https://github.com/felt/tippecanoe) v2.53.0 on
the `PATH` for the map tiles (CI builds it from the tag's source).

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

The build downloads the postal code area snapshot named in `data/geometry.lock.json` from this
repository's GitHub Releases, checks its SHA-256 and caches it in `.cache/`. The snapshot is
updated once a year; see "Postal code area geometry" in [etl/README.md](etl/README.md).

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
- Basemap: [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/),
  data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
