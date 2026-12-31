// Serietabeller för klubbens lag. Fylls automatiskt av scripts/fetch-tables.mjs (se deploy.yml).
import data from './tables.json';
import type { LagKey } from './lagen';

export interface TableRow {
  rank: number;
  team: string;
  ours: boolean; // Almtuna IS
  gp: number;
  w: number;
  otw: number;
  otl: number;
  l: number;
  diff: number;
  pts: number;
}
export interface LeagueTable {
  name: string;
  rows: TableRow[];
}

// What each position leads to, from the series rules for 2026/2027: Svenska Ishockeyförbundet (Hockeyallsvenskan) and
// Region Öst (Damtvåan Östra, U20 Herr and U18 Herr), see stockholmhockey.se > Tävling > Serie- och tävlingsbestämmelser.
// The key is the name of the series, season included, so a new season shows no groups until its rules are added here.
interface Zone { last: number; label: string }
const ZONES: Record<string, Zone[]> = {
  'HockeyAllsvenskan 2026/2027': [
    { last: 6, label: 'Direkt till kvartsfinal' },
    { last: 10, label: 'Play in till slutspelet' },
    { last: 12, label: 'Kvar i serien, inget slutspel' },
    { last: 14, label: 'Play out, risk för nedflyttning' },
  ],
  'DamTvåan Östra 2026/2027': [
    { last: 4, label: 'Slutspel om plats i kvalet till NDHL' },
    { last: 9, label: 'Kvar i serien' },
  ],
  'U20 Herr Regional Forts. 2026/2027': [
    { last: 4, label: 'Play off om plats i kvalet till U20 Nationell' },
    { last: 8, label: 'Kvar i U20 Regional' },
    { last: 10, label: 'Kvalslutspel om att få vara kvar' },
  ],
  'U18 Regional Herr Forts Vår 2026/2027': [
    { last: 1, label: 'Till SM-slutspelet' },
    { last: 4, label: 'Kvar i U18 Regional' },
    { last: 10, label: 'Slutspel om plats i U18 Regional' },
  ],
};

export interface TableGroup { label: string | null; rows: TableRow[] }
/** The rows split by what the position leads to, or one group without a label when the rules are not known. */
export function groups(t: LeagueTable): TableGroup[] {
  const zones = ZONES[t.name];
  // A different number of teams means that the rules above no longer fit.
  if (!zones || zones.at(-1)!.last !== t.rows.length) return [{ label: null, rows: t.rows }];
  return zones.map((z, i) => ({ label: z.label, rows: t.rows.slice(zones[i - 1]?.last ?? 0, z.last) }));
}

/** The name to show. The club's data still uses the old name of the women's series, which the federation calls HockeyTvåan Dam since 2026/2027. */
export const seriesName = (t: LeagueTable): string => t.name.replace(/^DamTvåan /i, 'HockeyTvåan Dam ');

const tables = data.tables as Record<string, LeagueTable | undefined>;
export const table = (team: LagKey): LeagueTable | null => {
  const t = tables[team];
  return t && t.rows.length > 0 ? t : null;
};
export const tablesUpdated: string | null = data.updated;
