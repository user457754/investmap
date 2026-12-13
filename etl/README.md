# etl/

The data pipeline. TypeScript scripts, run by Node directly, that:

1. **fetch** the Paavo geometry (WFS) and the statistics tables (PxWeb file interface, `.px`);
2. **normalise** them into the long format `(postal_code, metric, period, value, state)`;
3. compute **derived figures** (change percentages, percentiles, reference values, rent areas);
4. **validate** the result with data tests (area counts, value ranges, no suppression markers as values, leading zeros kept);
5. write text data to `data/` and a change report for the scheduled PR.

The source adapters, data tests and scheduled job arrive in later M1 changes.
