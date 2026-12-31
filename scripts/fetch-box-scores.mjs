// Fetches the club's own statistics per match (goals, assists and goalkeepers) from the open JSON API on almtuna.com
// and saves them in src/data/box-scores.json. The club's game center uses the same API.
// Only matches that are not saved yet are asked for: one request for the match list and one per missing match.
// GitHub Actions runs it with --after-match, which makes no request at all unless Almtuna has played a league match in the
// last three days that is not saved. By hand: npm run box-scores, with dates as arguments to fetch those again.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../src/data/box-scores.json', import.meta.url);
const API = 'https://www.almtuna.com/api';
const SEASON = 'ndcf81nlb3'; // 2026/2027, change for a new season
const SERIES = 'qQ9-594cW8OWD'; // Hockeyallsvenskan, same as in fetch-tables.mjs
const REGULAR = 'qQ9-af37Ti40B'; // regular season
const OUR_TEAM = '181c-181cv0b9i';
const PAUSE = 1000; // ms between requests
const headers = { 'user-agent': 'almtunasupporter.se match-stats-fetcher (+https://almtunasupporter.se)' };

const get = async (path) => {
  const res = await fetch(`${API}/${path}`, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
};

let matches = {};
try {
  ({ matches } = JSON.parse(await readFile(OUT, 'utf8')));
} catch {}

const again = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (process.argv.includes('--after-match')) {
  const HOUR = 3600_000;
  const { schedule } = JSON.parse(await readFile(new URL('../src/data/matches.json', import.meta.url), 'utf8'));
  // From 3 h after face-off, so that the match is over (see fetch-tables.mjs).
  const missing = schedule.some((m) => {
    const since = Date.now() - Date.parse(m.start);
    return m.kind === 'league' && since >= 3 * HOUR && since <= 72 * HOUR && !matches[m.date];
  });
  if (!missing) {
    console.log('No recent match is missing.');
    process.exit(0);
  }
}

const list = await get(`sports-v2/game-schedule?seasonUuid=${SEASON}&seriesUuid=${SERIES}&gameTypeUuid=${REGULAR}&gamePlace=all&played=all`).catch((err) => {
  // The site is still built when the club's API is down; the next run tries again.
  console.warn(`Match list: ${err.message}`);
  return { gameInfo: [] };
});
const wanted = (list.gameInfo ?? [])
  .filter((g) => g.state === 'post-game' && [g.homeTeamInfo, g.awayTeamInfo].some((t) => t.uuid === OUR_TEAM))
  .map((g) => ({ uuid: g.uuid, date: g.startDateTime.slice(0, 10), home: g.homeTeamInfo.uuid === OUR_TEAM, game: g }))
  .filter((g) => !matches[g.date] || again.includes(g.date));

let added = 0;
for (const { uuid, date, home, game } of wanted) {
  await new Promise((ok) => setTimeout(ok, PAUSE));
  try {
    const box = await get(`gameday/boxscore/${uuid}`);
    const team = (side, score) => {
      const name = (r) => (box.players[side][r.info.playerId] ?? box.goalkeepers[side][r.info.playerId])?.fullName;
      const whole = (r) => r.info.period === 0; // 0 is the whole match
      const players = box.stats[side].filter(whole).map((r) => ({ name: name(r), g: Number(r.G), a: Number(r.A) })).filter((p) => p.g || p.a);
      const keepers = box.gkStats[side].filter(whole).map((r) => ({ name: name(r), svs: Number(r.SVS), ga: Number(r.GA) })).filter((k) => k.svs || k.ga);
      if ([...players, ...keepers].some((p) => !p.name)) throw new Error('a player has no name');
      const goals = players.reduce((sum, p) => sum + p.g, 0);
      if (goals !== score) throw new Error(`${goals} goals in the statistics, ${score} in the score`);
      return { players, keepers };
    };
    const homeTeam = team('homeTeamValue', game.homeTeamInfo.score);
    const awayTeam = team('awayTeamValue', game.awayTeamInfo.score);
    matches[date] = home ? { ...homeTeam, opponent: awayTeam } : { ...awayTeam, opponent: homeTeam };
    added++;
  } catch (err) {
    console.warn(`Skipped ${date}: ${err.message}`);
  }
}

if (added) {
  const sorted = Object.fromEntries(Object.entries(matches).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(OUT, JSON.stringify({ matches: sorted }, null, 2) + '\n');
}
console.log(`${added} of ${wanted.length} matches fetched, ${Object.keys(matches).length} saved.`);
