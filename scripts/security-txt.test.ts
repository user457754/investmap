// Checks public/.well-known/security.txt (RFC 9116). The expiry check uses today's date on
// purpose: it starts failing 60 days before the file expires, so the file is renewed in time.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const RENEW_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export function securityTxtProblems(text: string, now: Date): string[] {
  const fields = new Map<string, string[]>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z-]+):\s*(.+)$/.exec(line);
    if (!match || line.startsWith('#')) continue;
    const [, name = '', value = ''] = match;
    fields.set(name.toLowerCase(), [...(fields.get(name.toLowerCase()) ?? []), value.trim()]);
  }
  const problems: string[] = [];
  const contacts = fields.get('contact') ?? [];
  if (contacts.length === 0) problems.push('no Contact field');
  for (const contact of contacts) {
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/security\/advisories\/new$/.test(contact)) {
      problems.push(`Contact is not a GitHub security advisory URL: ${contact}`);
    }
  }
  if (/mailto:|@[\w-]+\./.test(text)) problems.push('contains an e-mail address');
  const expires = fields.get('expires') ?? [];
  const expiry = expires.length === 1 ? new Date(expires[0] ?? '') : undefined;
  if (!expiry || Number.isNaN(expiry.getTime())) {
    problems.push('needs exactly one valid Expires field');
  } else if (expiry.getTime() - now.getTime() < RENEW_DAYS * DAY_MS) {
    problems.push(
      `security.txt must be renewed: it expires ${expiry.toISOString()}, less than ${RENEW_DAYS} days away`,
    );
  }
  if ((fields.get('preferred-languages') ?? []).join() !== 'fi, en') {
    problems.push('Preferred-Languages must be "fi, en"');
  }
  return problems;
}

const valid = [
  'Contact: https://github.com/owner/repo/security/advisories/new',
  'Expires: 2027-06-01T00:00:00.000Z',
  'Preferred-Languages: fi, en',
].join('\n');

describe('securityTxtProblems', () => {
  it('accepts a complete file far from expiry', () => {
    assert.deepEqual(securityTxtProblems(valid, new Date('2027-01-01')), []);
  });

  it('asks for renewal less than 60 days before expiry', () => {
    const problems = securityTxtProblems(valid, new Date('2027-04-15'));
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', /must be renewed/);
  });

  it('rejects an e-mail contact and a missing expiry', () => {
    const problems = securityTxtProblems('Contact: mailto:someone@example.org\n', new Date());
    assert.ok(problems.some((p) => /not a GitHub security advisory URL/.test(p)));
    assert.ok(problems.some((p) => /e-mail address/.test(p)));
    assert.ok(problems.some((p) => /Expires/.test(p)));
  });
});

describe('public/.well-known/security.txt', () => {
  it('is complete and not about to expire', () => {
    const path = join(import.meta.dirname, '..', 'public', '.well-known', 'security.txt');
    assert.deepEqual(securityTxtProblems(readFileSync(path, 'utf8'), new Date()), []);
  });
});
