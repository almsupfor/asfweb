// Fetches the matches and results of the women's team, U20 and U18 from the open JSON API on almtuna.com and saves them in
// src/data/team-matches.json. The men's matches have their own sources, see fetch-matches.mjs.
// Run by GitHub Actions once a day (see .github/workflows/deploy.yml) or by hand: npm run team-matches. One request per series.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../src/data/team-matches.json', import.meta.url);
const API = 'https://www.almtuna.com/api';
const SEASON = 'ndcf81nlb3'; // 2026/2027, change for a new season
const REGULAR = 'qQ9-af37Ti40B';
// The series being played now, same as in fetch-tables.mjs. The matches of an earlier series this season stay in the file,
// so U20's autumn series is kept although only the continuation is fetched.
const SERIES = { dam: 'qYE-42dTycW3f', j20: 'qZs-34TfXDye8', j18: 'qcv-3T9hTsDAh' };
const OUR_NAME = { dam: 'Almtuna IS Dam', j20: 'Almtuna IS U20', j18: 'Almtuna IS U18' };
const headers = { 'user-agent': 'almtunasupporter.se match-fetcher (+https://almtunasupporter.se)' };

let existing = { updated: null, season: SEASON, teams: {} };
try {
  existing = JSON.parse(await readFile(OUT, 'utf8'));
} catch {}

const isOurs = (team) => /^Almtuna\b/.test(team.names.long);

/** @param {string} series the id asked for, kept on each match so that the next fetch replaces only its own series */
function toMatch(g, series, key) {
  const [date, time] = g.startDateTime.split(' ');
  const timeKnown = !time.startsWith('00:00'); // midnight means that no time is set
  const name = (team) => (isOurs(team) ? OUR_NAME[key] : team.names.long);
  const played = g.state === 'post-game';
  return {
    date,
    start: timeKnown ? g.rawStartDateTime : null,
    timeKnown,
    home: name(g.homeTeamInfo),
    away: name(g.awayTeamInfo),
    isHome: isOurs(g.homeTeamInfo),
    venue: g.venueInfo?.name ?? null,
    series,
    ...(played && { homeScore: Number(g.homeTeamInfo.score), awayScore: Number(g.awayTeamInfo.score) }),
    ...(played && g.shootout ? { ext: 'SO' } : played && g.overtime ? { ext: 'OT' } : {}),
  };
}

const teams = existing.season === SEASON ? { ...existing.teams } : {};
// Another series can be given by hand, for example to add one that has ended: npm run team-matches -- j20=<series id>
const extra = process.argv.slice(2).map((arg) => arg.split('='));
for (const [key, series] of extra.length ? extra : Object.entries(SERIES)) {
  try {
    const res = await fetch(`${API}/sports-v2/game-schedule?seasonUuid=${SEASON}&seriesUuid=${series}&gameTypeUuid=${REGULAR}&gamePlace=all&played=all`, { headers, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const { gameInfo } = await res.json();
    if (!Array.isArray(gameInfo) || !gameInfo.length) throw new Error('no matches in the answer');
    const matches = gameInfo.filter((g) => isOurs(g.homeTeamInfo) !== isOurs(g.awayTeamInfo)).map((g) => toMatch(g, series, key));
    teams[key] = [...(teams[key] ?? []).filter((m) => m.series !== series), ...matches].sort((a, b) => a.date.localeCompare(b.date));
  } catch (err) {
    // Keep what is saved; the site is built all the same.
    console.warn(`Skipped ${key}: ${err.message}`);
  }
  await new Promise((ok) => setTimeout(ok, 1000));
}

const changed = JSON.stringify(teams) !== JSON.stringify(existing.teams) || existing.season !== SEASON;
const updated = changed ? new Date().toISOString() : existing.updated;
await writeFile(OUT, JSON.stringify({ updated, season: SEASON, teams }, null, 2) + '\n');
console.log(Object.entries(teams).map(([k, m]) => `${k}: ${m.length} matches, ${m.filter((x) => 'homeScore' in x).length} played`).join('; '));
