// Names and the publishing command of a statistics release.

/** `stats-<YYYY-MM-DD>-<first 8 hex digits of the bundle content SHA-256>`, date in UTC. */
export function releaseTag(now: Date, contentSha256: string): string {
  return `stats-${now.toISOString().slice(0, 10)}-${contentSha256.slice(0, 8)}`;
}

export function bundleFileName(contentSha256: string): string {
  return `stats.${contentSha256.slice(0, 8)}.json.gz`;
}

export function releaseAssetUrl(repo: string, tag: string, file: string): string {
  return `https://github.com/${repo}/releases/download/${tag}/${file}`;
}

export interface ReleaseCommandInput {
  repo: string;
  tag: string;
  /** Paths of every file to upload: the bundle first, then the sources. */
  paths: readonly string[];
  tables: readonly string[];
  classifications?: readonly string[];
  bundleSha256: string;
}

export function releaseCommand(input: ReleaseCommandInput): string {
  const date = /^stats-(\d{4}-\d{2}-\d{2})-/.exec(input.tag)?.[1] ?? input.tag;
  return [
    'gh release create',
    input.tag,
    ...input.paths.map((p) => JSON.stringify(p)),
    `--repo ${input.repo}`,
    `--title "Statistics ${date}"`,
    `--notes "Statistics Finland tables ${input.tables.join(', ')}${
      input.classifications?.length
        ? ` and classifications ${input.classifications.join(', ')}`
        : ''
    }, CC BY 4.0. Normalised bundle and the source files as downloaded. Bundle SHA-256 ${input.bundleSha256}."`,
  ].join(' ');
}
