// Rebuilds src/data/match-stats.json from the versions of squads.json in the git history. Makes no network requests.
// Normally fetch-squads.mjs keeps the file up to date. Run this by hand if a fetch was missed: npm run match-stats
// The history is read from origin/main (run "git fetch" first), or from the ref given as an argument.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { statDelta } from './lib/stat-delta.mjs';

const OUT = new URL('../src/data/match-stats.json', import.meta.url);
const FILE = 'src/data/squads.json';
const ref = process.argv[2] ?? 'origin/main';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const commits = git('log', '--reverse', '--format=%H', ref, '--', FILE).trim().split('\n').filter(Boolean);
const changes = { herr: [], dam: [], j20: [] };
let before = null;
for (const commit of commits) {
  const after = JSON.parse(git('show', `${commit}:${FILE}`));
  for (const team of Object.keys(changes)) {
    const delta = statDelta(before, after, team);
    if (delta) changes[team].push(delta);
  }
  before = after;
}
if (!changes.herr.length) {
  console.error(`No changes found in ${ref} (${commits.length} commits). Is the clone shallow? Keeping the file.`);
  process.exit(1);
}
await writeFile(OUT, JSON.stringify(changes, null, 2) + '\n');
console.log(`${commits.length} versions; ` + Object.entries(changes).map(([team, list]) => `${team}: ${list.length} changes`).join(', '));
