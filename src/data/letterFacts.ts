// Facts about the men's team for the suggestions on the Nyhetsbrev tab in /admin. Worked out when the site is built,
// from the same data as the public pages. Trips and meetings are added in the browser, see admin.astro.
import { schedule, results, fmtDay, fmtShortDay, fmtTime } from './matches';
import { playedMatches, summary } from './matchStats';
import { table } from './tables';
import { media, lagFor } from './media';

const SITE = 'https://almtunasupporter.se';

export interface LetterFacts {
  lastMatch: string | null;
  /** The latest match on its own, for the opening of the letter. */
  lastScore: { date: string; opponent: string; own: number; theirs: number } | null;
  results: string | null;
  table: string | null;
  /** More matches than are used, since some may have been played by the time the letter is written. */
  matches: { date: string; start: string | null; line: string; when: string; opponent: string; home: boolean; venue: string | null }[];
  articles: string | null;
  podcast: string | null;
}

const league = playedMatches.herr.filter((m) => !m.training);
const EXT = { OT: ' efter förlängning', SO: ' efter straffar' } as const;

function lastMatch() {
  const [m] = league;
  return m ? `${summary(m).join(' ')}\nMer om matchen: ${SITE}${m.href}/` : null;
}

function latestResults() {
  const lines = league.slice(0, 4).map((m) => `${fmtShortDay(m.result.date)}: ${m.home}–${m.away} ${m.result.homeScore}–${m.result.awayScore}${m.result.ext ? EXT[m.result.ext] : ''}`);
  return lines.length ? `${lines.join('\n')}\nAlla resultat: ${SITE}/matcher/` : null;
}

function tablePosition() {
  const t = table('herr');
  const i = t?.rows.findIndex((r) => r.ours) ?? -1;
  if (!t || i < 0) return null;
  const row = t.rows[i];
  const place = `${row.rank}${row.rank <= 2 ? ':a' : ':e'} plats`;
  const near = [
    t.rows[i - 1] && `Närmast före ligger ${t.rows[i - 1].team} med ${t.rows[i - 1].pts} poäng.`,
    t.rows[i + 1] && `Närmast efter ligger ${t.rows[i + 1].team} med ${t.rows[i + 1].pts}.`,
  ].filter(Boolean);
  return `Almtuna ligger på ${place} i HockeyAllsvenskan med ${row.pts} poäng efter ${row.gp} matcher. ${near.join(' ')}\nHela tabellen: ${SITE}/laget/`;
}

// Only headlines that name the team: the feed also holds the opponents' own news and "19.00: ..." notices for live reports.
function articles() {
  const list = media
    .filter((a) => a.type !== 'podd' && lagFor(a) === 'a-lag' && /almtuna/i.test(a.title) && !a.url.includes('/liverapportering/') && !/^\d{1,2}[.:]\d{2}/.test(a.title))
    .slice(0, 3);
  return list.length ? list.map((a) => `${a.title} (${a.source}, ${fmtShortDay(a.date)})\n${a.url}`).join('\n\n') : null;
}

function podcast() {
  const p = media.find((a) => a.type === 'podd');
  return p ? `Senaste avsnittet av Inside Almtuna kom den ${fmtShortDay(p.date)}: ${p.title.replace(/^Inside Almtuna\s*/i, '')}\n${p.url}` : null;
}

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
const played = new Set(results.map((r) => r.date));

export const letterFacts: LetterFacts = {
  lastMatch: lastMatch(),
  lastScore: league[0] ? { date: league[0].result.date, opponent: league[0].opponent, own: league[0].own, theirs: league[0].theirs } : null,
  results: latestResults(),
  table: tablePosition(),
  matches: schedule
    .filter((m) => m.kind === 'league' && m.date >= today && !played.has(m.date))
    .slice(0, 8)
    .map((m) => ({
      date: m.date,
      start: m.timeKnown ? m.start : null,
      when: `${fmtDay(m.date)}${m.timeKnown ? ` kl ${fmtTime(m)}` : ''}`,
      opponent: m.isHome ? m.away : m.home,
      home: m.isHome,
      venue: m.venue,
      line: `${fmtDay(m.date)}${m.timeKnown ? ` kl ${fmtTime(m)}` : `, ${fmtTime(m)}`}: ${m.home}–${m.away}${m.venue ? `, ${m.venue}` : ''}`,
    })),
  articles: articles(),
  podcast: podcast(),
};
