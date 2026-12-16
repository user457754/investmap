// The GitHub repository this checkout belongs to, for release URLs and `gh` commands.

import { execFileSync } from 'node:child_process';

/** `owner/name` of the GitHub `origin` remote. */
export function originRepo(): string {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url);
  if (!m?.[1]) throw new Error(`origin is not a GitHub repository: ${url}`);
  return m[1];
}
