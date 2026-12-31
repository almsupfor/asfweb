// Matches and results for each team. The men's come from matches.json, the others from team-matches.json
// (filled by scripts/fetch-team-matches.mjs, see deploy.yml).
import data from './team-matches.json';
import type { LagKey } from './lagen';
import { schedule, results, matchesUpdated, type Match, type Result } from './matches';

interface TeamMatch extends Omit<Match, 'kind'> {
  homeScore?: number; // only when played
  awayScore?: number;
  ext?: 'OT' | 'SO';
}
const teams = data.teams as Record<string, TeamMatch[] | undefined>;

export const teamSchedule = (lag: LagKey): Match[] =>
  lag === 'herr' ? schedule : (teams[lag] ?? []).map((m) => ({ ...m, kind: 'league' }));

/** Latest first, like the men's results. */
export const teamResults = (lag: LagKey): Result[] =>
  lag === 'herr'
    ? results
    : (teams[lag] ?? [])
        .filter((m) => m.homeScore !== undefined && m.awayScore !== undefined)
        .map((m) => ({ id: `${lag}-${m.date}`, date: m.date, home: m.home, away: m.away, homeScore: m.homeScore!, awayScore: m.awayScore!, ...(m.ext && { ext: m.ext }) }))
        .reverse();

export const teamMatchesUpdated = (lag: LagKey): string | null => (lag === 'herr' ? matchesUpdated : data.updated);
