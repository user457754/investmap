import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ResultFile } from '../normalise-data.ts';
import { BODY_LIMIT, prBody, prTitle } from './pr-body.ts';

const TAG = 'stats-2027-01-03-89abcdef';
const RUN = 'https://github.com/o/r/actions/runs/123';

function result(report: string): Extract<ResultFile, { status: 'released' }> {
  return {
    status: 'released',
    tag: TAG,
    releaseDir: `.cache/stats/${TAG}`,
    files: ['stats.89abcdef.json.gz', '13mu.px'],
    lockPath: 'data/stats.lock.json',
    title: 'Statistics 2027-01-03',
    notes: 'Statistics Finland tables 13mu, CC BY 4.0.',
    report,
  };
}

test('the title names the release tag', () => {
  assert.equal(prTitle(TAG), 'Update statistics to stats-2027-01-03-89abcdef');
});

test('a normal report: release link, run link, the whole report in a code block, a checklist', () => {
  const report =
    'Series: latest period\n  price_m2-flat2  2009–2026  2026: 460\n\n3 of 83 series changed';
  const body = prBody({ result: result(report), repo: 'o/r', runUrl: RUN });
  assert.ok(body.includes(`[${TAG}](https://github.com/o/r/releases/tag/${TAG})`));
  assert.ok(body.includes(`Run: ${RUN}`));
  assert.ok(body.includes('click **Approve and run workflows**'));
  assert.ok(body.includes(`\`\`\`\n${report}\n\`\`\`\n`));
  assert.match(body, /## Review\n\n- \[ \] /);
  assert.ok(!body.includes('shortened'));
});

test('a report with backticks cannot close the code block', () => {
  const body = prBody({ result: result('a ``` b'), repo: 'o/r', runUrl: RUN });
  assert.ok(body.includes('````\na ``` b\n````'));
});

test('Very long report: the body stays below the limit with a note pointing to the run', () => {
  const line = `  series_${'x'.repeat(60)}  2009–2026  2026: 1234`;
  const report = Array.from({ length: 5_000 }, () => line).join('\n');
  assert.ok(report.length > BODY_LIMIT);
  const body = prBody({ result: result(report), repo: 'o/r', runUrl: RUN });
  assert.ok(body.length < BODY_LIMIT, `${body.length}`);
  assert.match(
    body,
    /\[Report shortened: \d+ of 5000 lines shown\. The full report is in the artifact of https:\/\/github\.com\/o\/r\/actions\/runs\/123\]/,
  );
  // Cut at a line boundary, and the checklist is still there.
  assert.ok(body.includes(`${line}\n…\n[Report shortened`));
  assert.match(body, /## Review/);
});

test('a shop update: its own title, the review steps first, then the release and the report', () => {
  const tag = 'shops-2027-01-03-0123abcd';
  const report =
    'Grocery shops: 2850 (+12 since shops-2026-12-19-89abcdef).\n- without a road within 500 m (shown, no zone): 1\n  - node/104 Saaren kauppa';
  const body = prBody({
    kind: 'shops',
    result: {
      status: 'released',
      tag,
      releaseDir: `.cache/shops/${tag}`,
      files: ['shops.geojson.gz', 'zones.geojson.gz', 'summary.json'],
      lockPath: 'data/shops.lock.json',
      title: 'Grocery shops 2027-01-03',
      notes: 'ODbL',
      report,
    },
    repo: 'o/r',
    runUrl: RUN,
  });
  assert.equal(prTitle(tag, 'shops'), 'Update grocery shops to shops-2027-01-03-0123abcd');
  assert.match(body, /^To review: click \*\*Approve and run workflows\*\*/);
  assert.ok(
    body.indexOf('- [ ] The shop count') <
      body.indexOf(`[${tag}](https://github.com/o/r/releases/tag/${tag})`),
  );
  assert.ok(body.includes('`data/shops.lock.json`'));
  assert.ok(body.includes('Open Database License 1.0'));
  assert.ok(body.includes(`\`\`\`\n${report}\n\`\`\`\n`));
  assert.ok(body.includes('+12 since') && body.includes('Saaren kauppa'));
  assert.ok(!body.includes('statistics'));
});
