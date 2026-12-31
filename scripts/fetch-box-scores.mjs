// Fetches the club's own statistics per match (goals, assists and goalkeepers) from the open JSON API on almtuna.com
// and saves Almtuna's part in src/data/box-scores.json. The club's game center uses the same API.
// Run by hand: npm run box-scores. It is not part of the scheduled job, and only asks for matches that are not saved yet:
// one request for the match list and one per missing match. Give dates as arguments to fetch those again.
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

const again = process.argv.slice(2);
const { gameInfo } = await get(`sports-v2/game-schedule?seasonUuid=${SEASON}&seriesUuid=${SERIES}&gameTypeUuid=${REGULAR}&gamePlace=all&played=all`);
const wanted = gameInfo
  .filter((g) => g.state === 'post-game' && [g.homeTeamInfo, g.awayTeamInfo].some((t) => t.uuid === OUR_TEAM))
  .map((g) => ({ uuid: g.uuid, date: g.startDateTime.slice(0, 10), home: g.homeTeamInfo.uuid === OUR_TEAM, game: g }))
  .filter((g) => !matches[g.date] || again.includes(g.date));

let added = 0;
for (const { uuid, date, home, game } of wanted) {
  await new Promise((ok) => setTimeout(ok, PAUSE));
  try {
    const box = await get(`gameday/boxscore/${uuid}`);
    const side = home ? 'homeTeamValue' : 'awayTeamValue';
    const name = (r) => (box.players[side][r.info.playerId] ?? box.goalkeepers[side][r.info.playerId])?.fullName;
    const whole = (r) => r.info.period === 0; // 0 is the whole match
    const players = box.stats[side].filter(whole).map((r) => ({ name: name(r), g: Number(r.G), a: Number(r.A) })).filter((p) => p.g || p.a);
    const keepers = box.gkStats[side].filter(whole).map((r) => ({ name: name(r), svs: Number(r.SVS), ga: Number(r.GA) })).filter((k) => k.svs || k.ga);
    if ([...players, ...keepers].some((p) => !p.name)) throw new Error('a player has no name');
    const score = (home ? game.homeTeamInfo : game.awayTeamInfo).score;
    const goals = players.reduce((sum, p) => sum + p.g, 0);
    if (goals !== score) throw new Error(`${goals} goals in the statistics, ${score} in the score`);
    matches[date] = { players, keepers };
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
