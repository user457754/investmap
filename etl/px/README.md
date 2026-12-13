# etl/px/ – PC-Axis parser

`parse-px.ts` reads a complete PC-Axis (`.px`) file into dimensions and cells. It is pure: it takes bytes and does no I/O. It is strict on purpose, so that a changed or damaged source file stops the run instead of producing wrong values.

## What it accepts

- **Code pages:** `utf-8`, `iso-8859-1`, `iso-8859-15` and `windows-1252`, read from the `CODEPAGE` keyword. A file without `CODEPAGE` is read as `iso-8859-1`, the PC-Axis default. A leading byte order mark is removed.
- **Languages:** only the default language. Keywords written with a language tag (`VALUES[sv](…)`, `TITLE[en]`) are ignored.
- **Header syntax:** `;`-terminated statements, quoted lists over several lines, strings continued on the next line (`"abc"` followed by `"def"` reads as `abcdef`), keywords with subkeys such as `VALUENOTE("Tiedot","Neliöhinta (EUR/m2)")`, and `TLIST(…)` values.
- **Dimensions:** returned in `STUB` then `HEADING` order, each with name, labels (`VALUES`), codes (`CODES`, trimmed of surrounding spaces; the trimmed labels when there are no `CODES`), variable code (`VARIABLECODE`, if the file has one) and a time flag (`TIMEVAL` present).

## Cells and states

`values` (`Float64Array`) and `states` (`Uint8Array`) hold one entry per cell, in data order: the last dimension changes fastest. `cells(table)` yields each cell with its index in every dimension.

| Source cell           | State            | Value       |
| --------------------- | ---------------- | ----------- |
| a number, e.g. `-1.5` | `ok` (0)         | the number  |
| `"..."`               | `suppressed` (2) | `NaN`       |
| `"."` or `".."`       | `missing` (3)    | `NaN`       |

State 1 (`coarse`) belongs to the published data format and is never produced by the parser.

## What it rejects

Each error names the keyword or the cell (counted from 1):

- an unsupported code page, or invalid bytes in a `utf-8` file;
- any other quoted marker, such as `"-"`, and any unquoted cell that is not a decimal number;
- a data section whose number of cells differs from the product of the dimension sizes (the error states both numbers), or that lacks its closing `;`;
- a dimension without `VALUES`, `CODES` and `VALUES` of different lengths, a dimension named twice, and a file without `STUB`/`HEADING` or `DATA`.
