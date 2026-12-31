// The played matches, each with its own page: names, scorers, goalkeepers, a short summary and articles.
// The men's scorers come from the club's statistics per match (box-scores.json, see scripts/fetch-box-scores.mjs)
// and otherwise from match-stats.json: how the season totals changed between two fetches (see scripts/fetch-squads.mjs).
// They are only shown when the goals add up to the score, so a missed fetch leaves a match with just its result.
import data from './match-stats.json';
import boxScores from './box-scores.json';
import { fmtScore, type Result } from './matches';
import { teamResults, teamSchedule } from './teamMatches';
import { lagen, type LagKey } from './lagen';
import { media, lagFor, type MediaItem } from './media';

interface PlayerPoints { name: string; g: number; a: number }
interface KeeperLine { name: string; svs: number; ga: number }
interface Change { from: string; to: string; players: PlayerPoints[]; keepers: KeeperLine[] }

export interface PlayedMatch {
  lag: LagKey;
  result: Result;
  href: string;
  image: string;
  home: string;
  away: string;
  opponent: string;
  isHome: boolean;
  venue: string | null;
  training: boolean;
  own: number; // Almtuna's goals
  theirs: number;
  players: PlayerPoints[]; // scorers first; empty when unknown
  assistsKnown: boolean;
  keepers: KeeperLine[]; // empty when unknown
  opponentLines: { players: PlayerPoints[]; keepers: KeeperLine[] } | null; // only from the club's statistics for this match
  exact: boolean; // from the club's statistics for this match, not worked out from the season totals
}

interface TeamLines { players: PlayerPoints[]; keepers: KeeperLine[] }
const boxes = boxScores.matches as Record<string, (TeamLines & { opponent: TeamLines }) | undefined>;

function sumByName<T extends { name: string }>(rows: T[], keys: (keyof T)[]): T[] {
  const out = new Map<string, T>();
  for (const row of rows) {
    const sum = out.get(row.name);
    if (!sum) out.set(row.name, { ...row });
    else for (const key of keys) (sum[key] as number) += row[key] as number;
  }
  return [...out.values()].filter((row) => keys.some((key) => row[key] !== 0));
}

const total = <T,>(rows: T[], value: (row: T) => number) => rows.reduce((sum, row) => sum + value(row), 0);

function playedBy(lag: LagKey, base: string): PlayedMatch[] {
  const results = teamResults(lag);
  const schedule = teamSchedule(lag);
  const entry = (date: string) => schedule.find((m) => m.date === date);
  // Each change belongs to the last league match that had started when it was fetched. Several changes can belong to one
  // match: the first fetch can come the same evening and later ones hold corrections. A change that spans the start of
  // two matches cannot be split, so neither match gets any statistics.
  const league = results
    .map((r) => ({ date: r.date, start: Date.parse(entry(r.date)?.start ?? ''), kind: entry(r.date)?.kind }))
    .filter((m) => m.kind !== 'training' && !Number.isNaN(m.start))
    .sort((a, b) => a.start - b.start);
  const byMatch = new Map<string, Change[]>();
  const unclear = new Set<string>();
  for (const change of (data as Record<string, Change[] | undefined>)[lag] ?? []) {
    const started = league.filter((m) => m.start < Date.parse(change.to));
    const last = started.at(-1);
    if (!last) continue;
    const spanned = started.filter((m) => m.start > Date.parse(change.from));
    if (spanned.length > 1) spanned.forEach((m) => unclear.add(m.date));
    byMatch.set(last.date, [...(byMatch.get(last.date) ?? []), change]);
  }

  function statistics(date: string, own: number, theirs: number) {
    const none = { players: [] as PlayerPoints[], keepers: [] as KeeperLine[], assistsKnown: false, opponentLines: null, exact: false };
    const box = lag === 'herr' ? boxes[date] : undefined;
    const changes = box ? [box] : unclear.has(date) ? [] : (byMatch.get(date) ?? []);
    if (!changes.length) return none;
    const points = sumByName(changes.flatMap((c) => c.players), ['g', 'a']);
    const keepers = sumByName(changes.flatMap((c) => c.keepers), ['svs', 'ga']);
    if (points.some((p) => p.g < 0) || total(points, (p) => p.g) !== own) return none;
    // A goal has at most two assists. More than that, or a negative number, means an older match was corrected.
    const assistsKnown = points.every((p) => p.a >= 0) && total(points, (p) => p.a) <= 2 * own;
    const players = points
      .map((p) => (assistsKnown ? p : { ...p, a: 0 }))
      .filter((p) => p.g || p.a)
      .sort((a, b) => b.g + b.a - (a.g + a.a) || b.g - a.g || a.name.localeCompare(b.name, 'sv'));
    // The opponents can score more than the goalkeeper let in (empty net, shootout), but not fewer.
    const keepersOk = keepers.every((k) => k.svs >= 0 && k.ga >= 0) && total(keepers, (k) => k.ga) <= theirs;
    return { players, assistsKnown, exact: Boolean(box), opponentLines: box?.opponent ?? null, keepers: keepersOk ? keepers.sort((a, b) => b.svs - a.svs) : [] };
  }

  return results.map((result) => {
    // The schedule has the club's own spelling of the team names; the result source uses other ones for some teams.
    const m = entry(result.date);
    const isHome = /almtuna/i.test(result.home);
    const own = isHome ? result.homeScore : result.awayScore;
    const theirs = isHome ? result.awayScore : result.homeScore;
    const home = m?.home ?? result.home;
    const away = m?.away ?? result.away;
    return {
      lag,
      result,
      // The date alone is the address: a team name can be respelled later, and shared links must keep working.
      href: `${base}/${result.date}`,
      image: `${base}/${result.date}.png`,
      home,
      away,
      opponent: isHome ? away : home,
      isHome,
      venue: m?.venue ?? null,
      training: m?.kind === 'training',
      own,
      theirs,
      ...statistics(result.date, own, theirs),
    };
  });
}

/** Every team's played matches, latest first. The men's pages are at /matcher/<date>, the others' at /matcher/<team>/<date>. */
export const playedMatches = Object.fromEntries(lagen.map((l) => [l.key, playedBy(l.key, l.matcher)])) as Record<LagKey, PlayedMatch[]>;
export const matchHref = (r: Result, lag: LagKey = 'herr') => `${lagen.find((l) => l.key === lag)!.matcher}/${r.date}`;

// ---- summary text -------------------------------------------------------------------------------
const WORDS = ['noll', 'ett', 'två', 'tre', 'fyra', 'fem', 'sex', 'sju', 'åtta', 'nio', 'tio'];
const count = (n: number, one: string) => (n === 1 ? one : (WORDS[n] ?? String(n)));
const goals = (n: number) => `${count(n, 'ett')} mål`;
const assists = (n: number) => `${count(n, 'en')} assist`;
const names = new Intl.ListFormat('sv', { type: 'conjunction' });

const SUBJECT: Record<LagKey, string> = { herr: 'Almtuna', dam: 'Damlaget', j20: 'U20', j18: 'U18' };

/** A few sentences built from fixed phrases, so that nothing is claimed beyond the numbers. */
export function summary(m: PlayedMatch): string[] {
  const how = m.result.ext === 'OT' ? ' efter förlängning' : m.result.ext === 'SO' ? ' efter straffar' : '';
  const verb = m.own > m.theirs ? 'vann' : m.own < m.theirs ? 'förlorade' : 'spelade oavgjort';
  const out = [`${SUBJECT[m.lag]} ${verb} ${m.isHome ? 'hemma' : 'borta'} mot ${m.opponent} med ${m.own}–${m.theirs}${how}.`];

  // At most three players get a sentence of their own; a 26–0 win would otherwise become a wall of text.
  const stars = m.players.filter((p) => p.g >= 2 || p.g + p.a >= 3).slice(0, 3);
  for (const p of stars) {
    const did = [p.g && goals(p.g), p.a && assists(p.a)].filter(Boolean).join(' och ');
    out.push(`${p.name} ${p.g ? 'gjorde' : 'stod för'} ${did}.`);
  }
  const others = m.players.filter((p) => p.g && !stars.includes(p)).map((p) => (p.g > 1 ? `${p.name} (${count(p.g, 'ett')})` : p.name));
  if (others.length) {
    if (stars.some((p) => p.g)) out.push(`Även ${names.format(others)} gjorde mål.`);
    else if (others.length === 1) out.push(`${others[0]} gjorde Almtunas mål.`);
    else out.push(`Almtunas mål gjordes av ${names.format(others)}.`);
  }

  const [keeper, second] = m.keepers;
  if (m.keepers.length === 1 && keeper.svs) {
    out.push(`${keeper.name} räddade ${keeper.svs} skott${m.theirs === 0 ? ' och höll nollan' : ''}.`);
  } else if (m.keepers.length === 2) {
    out.push(`${keeper.name} räddade ${keeper.svs} skott och ${second.name} ${second.svs}.`);
  }
  return out;
}

/** "A, B 2 och C": the scorers with the number of goals when there is more than one. */
export const scorerList = (players: PlayerPoints[]) =>
  names.format(players.filter((p) => p.g).sort((a, b) => b.g - a.g || a.name.localeCompare(b.name, 'sv')).map((p) => (p.g > 1 ? `${p.name} ${p.g}` : p.name)));

export const matchTitle = (m: PlayedMatch) => `${m.home}–${m.away} ${fmtScore(m.result)}`;

// ---- articles and earlier meetings --------------------------------------------------------------
// The word that identifies a club: "Södertälje SK" gives "södertälje", "Leksands IF" gives "leksand".
const clubWord = (name: string) =>
  (name.split(/[\s/-]+/).find((w) => !/^(BIK|HC|HK|IF|IFK|IK|IS|SK|VIK)$/.test(w)) ?? name).toLowerCase().replace(/s$/, '');
const NICKNAMES: Record<string, string[]> = { södertälje: ['ssk'], östersund: ['öik'], oskarshamn: ['iko'], västerå: ['vik'] };
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 864e5;

const MEDIA_TEAM = { herr: 'a-lag', dam: 'dam', j20: 'j20', j18: 'j18' } as const;

/** Articles about the team from the match day and two days on whose headline names the opponent. */
export function matchArticles(m: PlayedMatch): MediaItem[] {
  const word = clubWord(m.opponent);
  const whole = [word, ...(NICKNAMES[word] ?? [])];
  const seen = new Set<string>(); // the same headline can be published at several addresses
  return media.filter((item) => {
    const days = daysBetween(m.result.date, item.date);
    if (item.type === 'podd' || lagFor(item) !== MEDIA_TEAM[m.lag] || days < 0 || days > 2) return false;
    const words = item.title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    // Long names match from the start of a word ("Modos", "Leksands"); short ones only as a whole word or with an s.
    if (!words.some((w) => whole.some((n) => (n.length > 3 ? w.startsWith(n) : w === n || w === `${n}s`)))) return false;
    return !seen.has(item.title) && Boolean(seen.add(item.title));
  });
}

/** The season's other matches against the same opponent, latest first. */
export const otherMeetings = (m: PlayedMatch) =>
  playedMatches[m.lag].filter((x) => x !== m && clubWord(x.opponent) === clubWord(m.opponent));
