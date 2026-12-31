// Hämtar serietabellerna för Herr (Hockeyallsvenskan), Dam och J20 från almtuna.com:s öppna JSON-API
// och sparar dem i src/data/tables.json. Klubbens egen sida använder samma API.
// Körs av GitHub Actions (se .github/workflows/deploy.yml) eller för hand: npm run tables
// With --after-match only the men's table is fetched, and only when Almtuna has just played and the table does not have the
// match yet. The scheduled runs in the evening use it, so the club's API gets no calls on other days.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../src/data/tables.json', import.meta.url);
const API = 'https://www.almtuna.com/api';
// U20 plays two series a season: the first until November, then the continuation from December ("U20 Regional Östra Forts").
// The ids are listed by sports-v2/season-series-game-types-filter. The link in src/data/lagen.ts uses the same id.
const SERIES = { herr: 'qQ9-594cW8OWD', dam: 'qYE-42dTycW3f', j20: 'qZs-34TfXDye8', j18: 'qcv-3T9hTsDAh' };
const OUR_TEAM = '181c-181cv0b9i'; // Almtuna IS: samma klubb i alla serier, markeras i tabellen
// Sajten skriver U20 och U18, medan API:et ibland fortfarande säger J20 och J18.
const visningsnamn = (namn) => namn.replace(/\bJ(20|18)\b/g, 'U$1');
const headers = { 'user-agent': 'almtunasupporter.se table-fetcher (+https://almtunasupporter.se)' };

const get = async (path) => {
  const res = await fetch(`${API}/${path}`, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
};

let existing = { updated: null, tables: {} };
try {
  existing = JSON.parse(await readFile(OUT, 'utf8'));
} catch {}

// The league match that ended lately, if any. 3 h covers intermissions, overtime and a shootout,
// so a table that counts a game still being played is never taken for the final one; after 14 h the daily fetch takes over.
const HOUR = 3600_000;
async function justPlayed() {
  const { schedule } = JSON.parse(await readFile(new URL('../src/data/matches.json', import.meta.url), 'utf8'));
  return schedule.find((m) => {
    const since = Date.now() - Date.parse(m.start);
    return m.kind === 'league' && since >= 3 * HOUR && since <= 14 * HOUR;
  });
}
const played = (t) => t?.rows.find((r) => r.ours)?.gp ?? 0;

const afterMatch = process.argv.includes('--after-match') ? await justPlayed() : null;
if (process.argv.includes('--after-match') && (!afterMatch || existing.match === afterMatch.date)) {
  console.log(afterMatch ? 'Matchen finns redan i tabellen.' : 'Ingen nyss spelad match.');
  process.exit(0);
}
const series = Object.entries(SERIES).filter(([key]) => !afterMatch || key === 'herr');

const tables = { ...existing.tables };
let failed = 0;
for (const [key, id] of series) {
  try {
    const ssgt = await get(`sports-v2/latest-ssgt/${id}`);
    const name = ssgt.names?.find((n) => n.language === 'sv')?.translation ?? ssgt.names?.[0]?.translation ?? '';
    const standings = await get(`statistics-v2/league-standings?ssgtUuid=${ssgt.uuid}`);
    if (!Array.isArray(standings.leagueStandings)) throw new Error('oväntat svar');
    tables[key] = {
      name,
      rows: standings.leagueStandings.map((r) => ({
        rank: r.Rank,
        team: visningsnamn(r.info?.teamInfo?.siteTeamDisplayName ?? r.info?.code ?? ''),
        // Damlaget och U20 har egna lag-id i API:et, så klubben känns också igen på namnet.
        ours: r.info?.teamInfo?.teamUuid === OUR_TEAM || /^Almtuna IS\b/.test(r.info?.teamInfo?.siteTeamDisplayName ?? ''),
        gp: r.GP, w: r.W, otw: r.OTW, otl: r.OTL, l: r.L, diff: r.Diff, pts: r.Points,
      })),
    };
  } catch (err) {
    failed++;
    console.warn(`Hoppade över ${key}: ${err.message}`);
  }
}

if (failed === series.length) {
  console.error('Inga tabeller gick att läsa. Behåller befintlig data.');
  process.exit(0);
}

const changed = JSON.stringify(tables) !== JSON.stringify(existing.tables);
// Uppdatera tidsstämpeln bara när något ändrats, så att schemat inte skapar tomma commits.
const updated = changed ? new Date().toISOString() : existing.updated;
// The date of the last match an evening fetch found in the table, so that the later runs the same evening do not ask again.
const match = afterMatch && played(tables.herr) > played(existing.tables.herr) ? afterMatch.date : existing.match;
await writeFile(OUT, JSON.stringify({ updated, match, tables }, null, 2) + '\n');
console.log(Object.entries(tables).map(([k, t]) => `${k}: ${t.rows.length} lag`).join(', '));
