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

/** `Statistics <YYYY-MM-DD>`, the date of the tag. */
export function releaseTitle(tag: string): string {
  const date = /^stats-(\d{4}-\d{2}-\d{2})-/.exec(tag)?.[1] ?? tag;
  return `Statistics ${date}`;
}

export function releaseNotes(
  input: Pick<ReleaseCommandInput, 'tables' | 'classifications' | 'bundleSha256'>,
): string {
  const classifications = input.classifications?.length
    ? ` and classifications ${input.classifications.join(', ')}`
    : '';
  return (
    `Statistics Finland tables ${input.tables.join(', ')}${classifications}, CC BY 4.0. ` +
    `Normalised bundle and the source files as downloaded. Bundle SHA-256 ${input.bundleSha256}.`
  );
}

export function releaseCommand(input: ReleaseCommandInput): string {
  return [
    'gh release create',
    input.tag,
    ...input.paths.map((p) => JSON.stringify(p)),
    `--repo ${input.repo}`,
    `--title "${releaseTitle(input.tag)}"`,
    `--notes "${releaseNotes(input)}"`,
  ].join(' ');
}
