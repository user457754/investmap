// Runs every *.test.ts under etl/, scripts/ and src/ with the Node test runner.
// Fails when no test files are found, which plain `node --test` does not guarantee.
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';

const ROOTS = ['etl', 'scripts', 'src'];

const files = ROOTS.flatMap((root) => globSync(`${root}/**/*.test.ts`)).sort();

if (files.length === 0) {
  console.error(`no test files found under ${ROOTS.join(', ')} (pattern **/*.test.ts)`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
