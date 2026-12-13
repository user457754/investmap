# scripts/

Project tooling run through npm scripts, not part of the ETL or the app.

- `test.ts` – runs every `*.test.ts` under `etl/`, `scripts/` and `src/` with the Node test runner, and fails when it finds none (`npm test`).

Later: `build-data`, which turns `data/` into the published JSON files and tiles.
