// Title and body of an update pull request, built from the result file that
// `npm run etl:normalise -- --result <file>` (statistics), `npm run etl:shops -- --result <file>`
// (distance layers) or `npm run etl:buildings -- --result <file>` (buildings) writes. Used by the
// scheduled update workflow.
//
// Usage: node etl/update/pr-body.ts [--kind stats|layers|buildings] --result <file> --repo <owner/name>
//          --run-url <url> --body <out>
// Prints the title and writes the body to <out>.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import type { BuildingsResultFile } from '../buildings/run.ts';
import type { ResultFile } from '../normalise-data.ts';
import type { DaycareCounts, LayerCounts, LayersResultFile } from '../layers/run.ts';

/** GitHub rejects pull request bodies longer than this many characters. */
export const BODY_LIMIT = 65_536;
/** Room left for the text around the report. */
const MARGIN = 2_000;

export type UpdateKind = 'stats' | 'layers' | 'buildings';

const KINDS: readonly string[] = ['stats', 'layers', 'buildings'];

type AnyResultFile = ResultFile | LayersResultFile | BuildingsResultFile;

export interface BodyInput {
  result: Extract<AnyResultFile, { status: 'released' }>;
  /** Which update: the statistics (the default), the distance layers or the buildings. */
  kind?: UpdateKind;
  /** `owner/name`. */
  repo: string;
  /** Link to the workflow run, whose artifact holds the full report. */
  runUrl: string;
}

export function prTitle(tag: string, kind: UpdateKind = 'stats'): string {
  if (kind === 'layers') return `Update distance layers to ${tag}`;
  if (kind === 'buildings') return `Update buildings to ${tag}`;
  return `Update statistics to ${tag}`;
}

/** A code fence longer than any backtick run in `text`, so the report cannot close it. */
function fence(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** The report, cut at a line boundary so the body stays below the limit. */
function shortened(report: string, room: number, runUrl: string): string {
  if (report.length <= room) return report;
  const lines = report.split('\n');
  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > room) break;
    kept.push(line);
    length += line.length + 1;
  }
  return (
    `${kept.join('\n')}\n…\n` +
    `[Report shortened: ${kept.length} of ${lines.length} lines shown. ` +
    `The full report is in the artifact of ${runUrl}]`
  );
}

/** A change in a count, signed; `new` for one the locked release does not have. */
function signed(change: number | null): string {
  if (change === null) return 'new';
  return change > 0 ? `+${change}` : change < 0 ? `−${-change}` : '0';
}

function layersHeadAndTail(
  result: BodyInput['result'],
  releaseUrl: string,
  runUrl: string,
): { head: string; tail: string } {
  if (!('counts' in result)) throw new Error(`${result.tag}: not a layer result file`);
  const { since, olderMap, layers, daycares, tram, bus } = result.counts;
  const head = [
    ...(olderMap === undefined
      ? []
      : [
          `> **Warning:** the OpenStreetMap data is of ${olderMap.osm}, older than that of ${since}, ${olderMap.since}. Merging takes the roads, the grocery shops and the OpenStreetMap daycares back in time. Run the update again for newer data, or merge if that does not matter.`,
          '',
        ]),
    'To review: click **Approve and run workflows** so the required checks run, check the count of each layer, its change and the places without a road below, then approve and merge.',
    '',
    '- [ ] The count of each layer and its change since the last release are plausible, and no grocery chain dropped sharply.',
    '- [ ] The places without a road within 500 m, named in the report, are genuinely off the road network.',
    '- [ ] The municipalities with no PTV daycare have a plausible number of daycares from OpenStreetMap.',
    '- [ ] No city lost many of its bus stops, where the bus stops are listed by city below.',
    '- [ ] Every required check passed on this pull request.',
    '',
    `The monthly layer update processed a new OpenStreetMap extract, the school register, PTV and the timetables, and published the release [${result.tag}](${releaseUrl}).`,
    `Every asset was downloaded again and matched \`${result.lockPath}\` before this pull request was opened.`,
    `This pull request changes only \`${result.lockPath}\`; the site keeps the current layers until it is merged.`,
    "The release is under the Open Database License 1.0, © OpenStreetMap contributors. The schools are from Tilastokeskus' register of educational institutions (CC BY 4.0), the daycares from Suomi.fi-palvelutietovaranto (CC0 1.0), filled from OpenStreetMap, and the stations and stops from the timetables of Fintraffic / digitraffic.fi, HSL and Tampereen kaupunki and from Fintraffic's national timetable (CC BY 4.0).",
    '',
    `Run: ${runUrl}`,
    '',
    '## Layers',
    '',
    `| Layer | Places | Change${since === null ? '' : ` since ${since}`} | Without a road |`,
    '| --- | ---: | ---: | ---: |',
    ...layers.map(
      (l) => `| ${l.label} (\`${l.id}\`) | ${l.total} | ${signed(l.change)} | ${l.unsnapped} |`,
    ),
    '',
    ...(daycares === undefined ? [] : daycareLines(daycares)),
    ...(tram === undefined ? [] : tramLines(tram)),
    ...(bus === undefined ? [] : busLines(bus)),
    '## Report',
    '',
  ].join('\n');
  return { head, tail: '' };
}

/** The daycares by source, and every municipality where PTV has none, by name. */
function daycareLines({ ptv, osm, noPtv }: DaycareCounts): string[] {
  const names = noPtv.map((m) => `${m.name} ${m.osm}`).join(', ');
  return [
    '## Daycares',
    '',
    `By source: ${ptv} from PTV, ${osm} added from OpenStreetMap.`,
    '',
    noPtv.length === 0
      ? 'Every municipality has a PTV daycare.'
      : `Municipalities with no PTV daycare: ${noPtv.length}, ` +
        `${noPtv.filter((m) => m.osm === 0).length} of them with none from OpenStreetMap either. ` +
        `Each with its number of OpenStreetMap daycares: ${names}.`,
    '',
  ];
}

/** The tram stops by source, where a source that lost some would not show in the total. */
function tramLines(counts: NonNullable<LayerCounts['tram']>): string[] {
  const names: Partial<Record<string, string>> = { hsl: 'HSL', tampere: 'Tampere' };
  return [
    '## Tram stops',
    '',
    `By source: ${counts.map((c) => `${names[c.source] ?? c.source} ${c.count}`).join(', ')}.`,
    '',
  ];
}

/** The bus stops of the largest cities, which the national timetable could lose one by one. */
function busLines(cities: NonNullable<LayerCounts['bus']>): string[] {
  return [
    '## Bus stops',
    '',
    `By city, with the fewest allowed: ${cities.map((c) => `${c.name} ${c.count} (${c.minimum})`).join(', ')}.`,
    '',
  ];
}

function buildingsHeadAndTail(
  result: BodyInput['result'],
  releaseUrl: string,
  runUrl: string,
): { head: string; tail: string } {
  if (!('coverage' in result)) throw new Error(`${result.tag}: not a building result file`);
  const head = [
    'To review: click **Approve and run workflows** so the required checks run, check the coverage of each series, its change and the unplaced share below, then approve and merge.',
    '',
    '- [ ] No series lost many areas since the last release, and every change is explained by the register.',
    '- [ ] The share of dwellings outside every postal code area is small (the run fails above 5 %).',
    '- [ ] The counts left out in the report (unknown years and heating, stale and expired permits) are plausible.',
    '- [ ] Every required check passed on this pull request.',
    '',
    `The monthly building update read Ryhti's building package and permit service and published the release [${result.tag}](${releaseUrl}).`,
    `Every asset was downloaded again and matched \`${result.lockPath}\` before this pull request was opened.`,
    `This pull request changes only \`${result.lockPath}\`; the site keeps the current building figures until it is merged.`,
    'The data is from Rakennetun ympäristön tietojärjestelmä Ryhti / Lähde: Syke, under CC BY 4.0.',
    '',
    `Run: ${runUrl}`,
    '',
    '## Coverage',
    '',
    '| Series | Period | Areas with a value | Change |',
    '| --- | --- | ---: | ---: |',
    ...result.coverage.map(
      (c) => `| \`${c.id}\` | ${c.period} | ${c.areas} | ${signed(c.change)} |`,
    ),
    '',
    `Dwellings outside every postal code area: ${result.unplacedPercent.toFixed(2)} %.`,
    '',
    '## Report',
    '',
  ].join('\n');
  return { head, tail: '' };
}

export function prBody({ result, repo, runUrl, kind = 'stats' }: BodyInput): string {
  const releaseUrl = `https://github.com/${repo}/releases/tag/${result.tag}`;
  if (kind === 'layers' || kind === 'buildings') {
    const { head, tail } = (kind === 'layers' ? layersHeadAndTail : buildingsHeadAndTail)(
      result,
      releaseUrl,
      runUrl,
    );
    const report = shortened(
      result.report,
      BODY_LIMIT - MARGIN - head.length - tail.length,
      runUrl,
    );
    const f = fence(report);
    return `${head}${f}\n${report}\n${f}\n${tail}`;
  }
  const head = [
    `The monthly statistics update found new data and published the release [${result.tag}](${releaseUrl}).`,
    `Every asset was downloaded again and matched \`${result.lockPath}\` before this pull request was opened.`,
    `This pull request changes only \`${result.lockPath}\`; the site keeps the current statistics until it is merged.`,
    '',
    'To review: click **Approve and run workflows** so the required checks run, check the report below, then approve and merge.',
    '',
    `Run: ${runUrl}`,
    '',
    '## Change report',
    '',
  ].join('\n');
  const tail = [
    '',
    '## Review',
    '',
    '- [ ] The areas with a value in each series are within the expected range, and no series dropped sharply.',
    '- [ ] The changed series, areas and added periods match what Statistics Finland published.',
    '- [ ] Unmapped and acknowledged postal codes are expected; codes reported as no longer needed are removed in a follow-up.',
    '- [ ] Every required check passed on this pull request.',
    '',
  ].join('\n');
  const room = BODY_LIMIT - MARGIN - head.length - tail.length;
  const report = shortened(result.report, room, runUrl);
  const f = fence(report);
  return `${head}${f}\n${report}\n${f}\n${tail}`;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      kind: { type: 'string', default: 'stats' },
      result: { type: 'string' },
      repo: { type: 'string' },
      'run-url': { type: 'string' },
      body: { type: 'string' },
    },
  });
  const { kind, result: resultPath, repo, 'run-url': runUrl, body } = values;
  if (!resultPath || !repo || !runUrl || !body || !KINDS.includes(kind)) {
    throw new Error(
      'usage: pr-body.ts [--kind stats|layers|buildings] --result <file> --repo <owner/name> --run-url <url> --body <out>',
    );
  }
  const result = JSON.parse(readFileSync(resultPath, 'utf8')) as AnyResultFile;
  if (result.status !== 'released') {
    throw new Error(`${resultPath}: status ${result.status}, no pull request to describe`);
  }
  writeFileSync(body, prBody({ result, repo, runUrl, kind: kind as UpdateKind }));
  console.log(prTitle(result.tag, kind as UpdateKind));
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
